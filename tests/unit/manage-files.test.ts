// C-16: the Files API (key validation, multipart uploads, replace, trash, listing, download) on Miniflare R2 and D1.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import {
  checkExistingKey, checkUploadKey, declaredTypeMatches, FILES_TEXT, looksLikeAudio, MAX_FILE_BYTES, MiB, moveToTrash, partLayoutProblem,
  samplePublicUrl, SAMPLES_PUBLIC_BASE,
} from '../../src/lib/manage-files';
import type { ManageDeps } from '../../src/lib/manage-handler';
import type { R2AdminBucket } from '../../src/lib/r2';
import { resetDb } from './helpers/d1';
import { ADMIN, baseEnv, call, mailbox, signIn, startHarness, type Harness } from './helpers/manage';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));
const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const products = Object.values(catalogue.products);
const PKG = products.find((p) => p.kind === 'package')!.sku;
const CHOREO = products.find((p) => p.kind === 'choreography')!.sku;
const LICENCE = products.find((p) => p.kind === 'licence')!.sku;
const PERUSAL = products.find((p) => p.kind === 'perusal')!;
const MAPPED = PERUSAL.perusalScripts![0];

let h: Harness;
beforeAll(async () => { h = await startHarness(); }, 60000);
afterAll(async () => { await h?.dispose(); });

async function wipe(bucket: R2AdminBucket) {
  for (;;) {
    const page = await bucket.list({ limit: 1000 });
    if (!page.objects.length) return;
    await bucket.delete(page.objects.map((o) => o.key));
  }
}

let deps: ManageDeps & { mails: ReturnType<typeof mailbox>['mails'] };
let token: string;
beforeEach(async () => {
  await resetDb(h.db);
  await wipe(h.deliverables);
  await wipe(h.samples);
  const box = mailbox();
  deps = { fetch: box.fetch, catalogue, mails: box.mails };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  token = await signIn(baseEnv(h), deps);
});

const env = () => baseEnv(h);
const api = (path: string, body?: unknown) => call(env(), deps, path, { body, cookie: token });
const get = (path: string) => call(env(), deps, path, { cookie: token });
const part = (uploadId: string, n: number, bytes: Uint8Array) =>
  call(env(), deps, `files/upload/part?uploadId=${encodeURIComponent(uploadId)}&partNumber=${n}`, {
    raw: bytes as BodyInit, cookie: token, headers: { 'content-length': String(bytes.byteLength) },
  });
const bytesOf = (n: number, seed = 1) => new Uint8Array(n).map((_, i) => (i * 31 + seed) & 0xff);
const read = async (bucket: R2AdminBucket, key: string) => {
  const o = await bucket.get(key);
  return o && 'body' in o ? new Uint8Array(await new Response(o.body).arrayBuffer()) : null;
};
const auditActions = async () => (await h.db.prepare('SELECT action, detail FROM admin_audit ORDER BY id').all<{ action: string; detail: string }>()).results.filter((r) => !r.action.startsWith('sign-in'));

/** start -> parts -> complete; returns the complete response. */
async function upload(bucket: 'deliverables' | 'samples', key: string, parts: Uint8Array[], extra: Record<string, unknown> = {}) {
  const start = await api('files/upload/start', { bucket, key, contentType: '', ...extra });
  if (start.status !== 200) return start;
  const { uploadId } = await start.json() as { uploadId: string };
  const done: { partNumber: number; etag: string }[] = [];
  for (const [i, b] of parts.entries()) {
    const r = await part(uploadId, i + 1, b);
    if (r.status !== 200) return r;
    const j = await r.json() as { partNumber: number; etag: string };
    done.push({ partNumber: j.partNumber, etag: j.etag });
  }
  return api('files/upload/complete', { uploadId, parts: done });
}

describe('key validation', () => {
  it('accepts products/<package|choreography sku>/<name> with an allowed type', () => {
    expect(checkUploadKey('deliverables', `products/${PKG}/The Prize - Script (Word).docx`, catalogue)).toMatchObject({
      ok: true, contentType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', sku: PKG,
    });
    for (const ext of ['pdf', 'doc', 'zip', 'mp3', 'm4a', 'mp4', 'mov', 'png', 'jpg', 'JPEG', 'webp', 'txt']) {
      expect(checkUploadKey('deliverables', `products/${CHOREO}/file.${ext}`, catalogue).ok, ext).toBe(true);
    }
    expect(checkUploadKey('deliverables', `products/${PERUSAL.sku}/A - Perusal Script.pdf`, catalogue).ok).toBe(true);
  });

  it('refuses traversal, nesting, hidden and junk names, control and bidi characters, long names', () => {
    const bad = [
      `products/${PKG}/../${CHOREO}/a.pdf`, `products/${PKG}/..`, `products/${PKG}/a..pdf`, `products/${PKG}/sub/a.pdf`,
      `products/${PKG}/`, `products/${PKG}/.hidden.pdf`, `products/${PKG}/_draft.pdf`, `products/${PKG}/a.pdf~`,
      `products/${PKG}/.DS_Store`, `products/${PKG}/Thumbs.db`, `products/${PKG}/a\u0007.pdf`, `products/${PKG}/a\\b.pdf`,
      `products/${PKG}/fdp‮.exe.pdf`, `products/${PKG}/ a.pdf`, `products/${PKG}/${'x'.repeat(197)}.pdf`,
      `/products/${PKG}/a.pdf`, `products//a.pdf`, `licences/ord_1/EP-2026-0001.pdf`, `reports/rpt_1/a.png`, `trash/x/a.pdf`,
      `PRODUCTS/${PKG}/a.pdf`, '', 42, null,
    ];
    for (const key of bad) expect(checkUploadKey('deliverables', key, catalogue).ok, String(key)).toBe(false);
    expect(checkUploadKey('deliverables', `products/${PKG}/${'x'.repeat(196)}.pdf`, catalogue).ok).toBe(true); // 200 characters
  });

  it('refuses another sku, the licence and unknown skus, and non-PDF perusal files', () => {
    expect(checkUploadKey('deliverables', `products/${LICENCE}/a.pdf`, catalogue)).toMatchObject({ ok: false, error: 'no_files' });
    expect(checkUploadKey('deliverables', 'products/no-such-sku/a.pdf', catalogue)).toMatchObject({ ok: false, error: 'no_files' });
    expect(checkUploadKey('deliverables', `products/${PERUSAL.sku}/a.zip`, catalogue)).toMatchObject({ ok: false, status: 415 });
  });

  it('refuses executables, html, js, svg and anything without an allowed extension', () => {
    for (const name of ['a.exe', 'a.html', 'a.htm', 'a.js', 'a.mjs', 'a.svg', 'a.bat', 'a.sh', 'a.wav', 'a', 'a.pdf.exe', 'a.php']) {
      expect(checkUploadKey('deliverables', `products/${PKG}/${name}`, catalogue), name).toMatchObject({ ok: false });
    }
  });

  it('samples: <folder>/<name>.(mp3|m4a|wav) only', () => {
    expect(checkUploadKey('samples', 'the-prize/1. The Prize (Sample).mp3', catalogue)).toMatchObject({ ok: true, contentType: 'audio/mpeg', folder: 'the-prize' });
    expect(checkUploadKey('samples', 'its-a-jungle-out-there/Song.m4a', catalogue).ok).toBe(true);
    expect(checkUploadKey('samples', 'x/Song.WAV', catalogue).ok).toBe(true);
    for (const key of ['Song.mp3', 'The-Prize/Song.mp3', 'the prize/Song.mp3', 'trash/Song.mp3', 'a/b/Song.mp3', '-x/Song.mp3', 'x/Song.pdf', 'x/Song.html', 'x/.Song.mp3', '../Song.mp3']) {
      expect(checkUploadKey('samples', key, catalogue).ok, key).toBe(false);
    }
    expect(checkUploadKey('elsewhere', 'x/Song.mp3', catalogue)).toMatchObject({ ok: false, error: 'bad_bucket' });
  });

  it('a declared content type must fit the extension (or be empty or generic)', () => {
    expect(declaredTypeMatches('', 'pdf')).toBe(true);
    expect(declaredTypeMatches('application/octet-stream', 'docx')).toBe(true);
    expect(declaredTypeMatches('application/x-zip-compressed', 'zip')).toBe(true);
    expect(declaredTypeMatches('audio/mpeg', 'mp3')).toBe(true);
    expect(declaredTypeMatches('text/html', 'pdf')).toBe(false);
    expect(declaredTypeMatches('image/svg+xml', 'png')).toBe(false);
    expect(declaredTypeMatches(5, 'pdf')).toBe(false);
  });

  it('existing keys: visible files in a product folder or the samples bucket, never trash or other prefixes', () => {
    expect(checkExistingKey('deliverables', `products/${LICENCE}/old.pdf`, catalogue).ok).toBe(true);
    expect(checkExistingKey('samples', '2. What If (Sample).mp3', catalogue)).toMatchObject({ ok: true, folder: '' });
    for (const key of [`licences/ord/EP.pdf`, `products/${PKG}/../x.pdf`, `products/${PKG}/a/b.pdf`, 'trash/2026/products/x/a.pdf', `products/${PKG}/.DS_Store`]) {
      expect(checkExistingKey('deliverables', key, catalogue).ok, key).toBe(false);
    }
    expect(checkExistingKey('samples', 'trash/2026/x/a.mp3', catalogue).ok).toBe(false);
  });

  it('sample audio signatures and public URLs', () => {
    expect(looksLikeAudio('mp3', new TextEncoder().encode('ID3\u0004rest'))).toBe(true);
    expect(looksLikeAudio('mp3', new Uint8Array([0xff, 0xfb, 0x90, 0x00]))).toBe(true);
    expect(looksLikeAudio('mp3', new TextEncoder().encode('<html>'))).toBe(false);
    expect(looksLikeAudio('m4a', new TextEncoder().encode('\0\0\0 ftypM4A '))).toBe(true);
    expect(looksLikeAudio('wav', new TextEncoder().encode('RIFF\0\0\0\0WAVEfmt '))).toBe(true);
    expect(samplePublicUrl("the-talent-show/Don't Try (Sample).mp3")).toBe(`${SAMPLES_PUBLIC_BASE}the-talent-show/Don%27t%20Try%20%28Sample%29.mp3`);
  });

  it('part layout: equal parts of at least 5 MiB except a smaller or equal last part, at most 500 MiB', () => {
    const p = (...sizes: number[]) => sizes.map((size, i) => ({ part_number: i + 1, size, etag: `e${i}` }));
    expect(partLayoutProblem(p(10))).toBeNull();
    expect(partLayoutProblem(p(5 * MiB, 5 * MiB, 2 * MiB))).toBeNull();
    expect(partLayoutProblem(p(5 * MiB, 5 * MiB))).toBeNull();
    expect(partLayoutProblem(p(4 * MiB, 1))).toBe(FILES_TEXT.partSize);
    expect(partLayoutProblem(p(6 * MiB, 5 * MiB, 1))).toBe(FILES_TEXT.partSize);
    expect(partLayoutProblem(p(5 * MiB, 6 * MiB))).toBe(FILES_TEXT.partSize);
    expect(partLayoutProblem([{ part_number: 2, size: 1, etag: 'x' }])).toBe(FILES_TEXT.partsMismatch);
    expect(partLayoutProblem(p(...Array(11).fill(50 * MiB)))).toBe(FILES_TEXT.tooLarge);
    expect(partLayoutProblem([])).toBe(FILES_TEXT.partsMismatch);
  });
});

describe('uploads', () => {
  it('a 12 MiB file in three parts lands in the product folder, typed by its extension, audited', async () => {
    const parts = [bytesOf(5 * MiB, 1), bytesOf(5 * MiB, 2), bytesOf(2 * MiB, 3)];
    const key = `products/${PKG}/Big Rehearsal Tracks.zip`;
    const res = await upload('deliverables', key, parts);
    expect(res.status).toBe(200);
    const body = await res.json() as { ok: boolean; replaced: boolean; file: { key: string; size: number } };
    expect(body).toMatchObject({ ok: true, replaced: false, file: { key, size: 12 * MiB, name: 'Big Rehearsal Tracks.zip' } });
    const head = await h.deliverables.head(key);
    expect(head?.size).toBe(12 * MiB);
    expect(head?.httpMetadata?.contentType).toBe('application/zip');
    const got = await read(h.deliverables, key);
    expect(Buffer.from(got!).equals(Buffer.concat(parts.map((p) => Buffer.from(p))))).toBe(true);
    expect((await auditActions()).map((a) => a.action)).toEqual(['upload-start', 'upload']);
    expect((await auditActions())[1].detail).toBe(`deliverables:${key} (${12 * MiB} bytes)`);
    // It shows in the listing.
    const list = await (await get('files')).json() as any;
    const prod = list.deliverables.products.find((p: any) => p.sku === PKG);
    expect(prod).toMatchObject({ takesFiles: true, deliveredFrom: 'bucket' });
    expect(prod.files.map((f: any) => f.name)).toEqual(['Big Rehearsal Tracks.zip']);
  });

  it('a small file is one part', async () => {
    const res = await upload('deliverables', `products/${CHOREO}/Notes.txt`, [new TextEncoder().encode('hello')]);
    expect(res.status).toBe(200);
    expect(new TextDecoder().decode((await read(h.deliverables, `products/${CHOREO}/Notes.txt`))!)).toBe('hello');
  });

  it('an existing key is refused (409) without replace: true, and nothing is overwritten', async () => {
    const key = `products/${PKG}/Script.pdf`;
    await h.deliverables.put(key, new TextEncoder().encode('%PDF old'));
    const res = await api('files/upload/start', { bucket: 'deliverables', key });
    expect(res.status).toBe(409);
    expect(await res.json()).toMatchObject({ ok: false, error: 'exists', message: FILES_TEXT.exists });
    expect(new TextDecoder().decode((await read(h.deliverables, key))!)).toBe('%PDF old');
  });

  it('replace: true overwrites, and the old version is kept in the trash', async () => {
    const key = `products/${PKG}/Script.pdf`;
    await h.deliverables.put(key, new TextEncoder().encode('%PDF old'));
    const res = await upload('deliverables', key, [new TextEncoder().encode('%PDF new')], { replace: true });
    expect(res.status).toBe(200);
    const body = await res.json() as { replaced: boolean; trashKey: string };
    expect(body.replaced).toBe(true);
    expect(body.trashKey).toMatch(new RegExp(`^trash/\\d{4}-\\d{2}-\\d{2}T[^/]+Z/${key.replace(/[.()]/g, '\\$&')}$`));
    expect(new TextDecoder().decode((await read(h.deliverables, key))!)).toBe('%PDF new');
    expect(new TextDecoder().decode((await read(h.deliverables, body.trashKey))!)).toBe('%PDF old');
    expect((await auditActions()).at(-1)!.action).toBe('replace');
  });

  it('a file that appears between start and complete is not overwritten without the flag', async () => {
    const key = `products/${PKG}/Race.pdf`;
    const start = await api('files/upload/start', { bucket: 'deliverables', key });
    const { uploadId } = await start.json() as { uploadId: string };
    const p = await (await part(uploadId, 1, new TextEncoder().encode('%PDF mine'))).json() as { etag: string };
    await h.deliverables.put(key, new TextEncoder().encode('%PDF theirs'));
    const done = await api('files/upload/complete', { uploadId, parts: [{ partNumber: 1, etag: p.etag }] });
    expect(done.status).toBe(409);
    expect(new TextDecoder().decode((await read(h.deliverables, key))!)).toBe('%PDF theirs');
  });

  it('refuses bad keys and types at start', async () => {
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/../x.pdf` })).status).toBe(400);
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${LICENCE}/x.pdf` })).status).toBe(400);
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/x.html` })).status).toBe(415);
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/x.pdf`, contentType: 'text/html' })).status).toBe(415);
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/x.pdf`, size: MAX_FILE_BYTES + 1 })).status).toBe(413);
    expect((await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/x.pdf`, replace: 'yes' })).status).toBe(400);
    expect((await api('files/upload/start', { bucket: 'nope', key: 'a/b.mp3' })).status).toBe(400);
    expect(await h.db.prepare('SELECT COUNT(*) AS n FROM admin_uploads').first<{ n: number }>()).toEqual({ n: 0 });
  });

  it('part checks: number range, length, size cap, layout, unknown or finished uploads', async () => {
    const start = await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/Parts.zip` });
    const { uploadId } = await start.json() as { uploadId: string };
    expect((await part(uploadId, 0, bytesOf(10))).status).toBe(400);
    expect((await part(uploadId, 101, bytesOf(10))).status).toBe(400);
    expect((await part('no-such-upload', 1, bytesOf(10))).status).toBe(404);
    const noLength = await call(env(), deps, `files/upload/part?uploadId=${encodeURIComponent(uploadId)}&partNumber=1`, { raw: bytesOf(10), cookie: token });
    expect([400, 411]).toContain(noLength.status);
    const tooBig = await call(env(), deps, `files/upload/part?uploadId=${encodeURIComponent(uploadId)}&partNumber=1`, {
      raw: bytesOf(10), cookie: token, headers: { 'content-length': String(50 * MiB + 1) },
    });
    expect(tooBig.status).toBe(413);
    // Pretend 499 MiB is already uploaded: a 2 MiB part would pass the 500 MiB cap.
    await h.db.prepare('INSERT INTO admin_upload_parts (upload_id, part_number, size, etag) VALUES (?, 2, ?, ?)').bind(uploadId, 499 * MiB, 'x').run();
    expect((await part(uploadId, 1, bytesOf(2 * MiB))).status).toBe(413);
    await h.db.prepare('DELETE FROM admin_upload_parts WHERE upload_id = ?').bind(uploadId).run();
    // Two small parts: the first is under 5 MiB, so complete refuses the layout.
    const a = await (await part(uploadId, 1, bytesOf(1000))).json() as { etag: string };
    const b = await (await part(uploadId, 2, bytesOf(10))).json() as { etag: string };
    const bad = await api('files/upload/complete', { uploadId, parts: [{ partNumber: 1, etag: a.etag }, { partNumber: 2, etag: b.etag }] });
    expect(bad.status).toBe(400);
    expect((await bad.json()).error).toBe('part_size');
    // Parts that do not match what was stored.
    const mismatch = await api('files/upload/complete', { uploadId, parts: [{ partNumber: 1, etag: 'forged' }] });
    expect(mismatch.status).toBe(400);
    expect((await mismatch.json()).error).toBe('parts_mismatch');
    // Abort ends it; later parts are refused.
    const abort = await api('files/upload/abort', { uploadId });
    expect(abort.status).toBe(200);
    expect((await part(uploadId, 3, bytesOf(10))).status).toBe(404);
    expect((await api('files/upload/abort', { uploadId })).status).toBe(404);
    expect(await h.deliverables.head(`products/${PKG}/Parts.zip`)).toBeNull();
    expect((await auditActions()).map((x) => x.action)).toEqual(['upload-start', 'upload-abort']);
  });

  it('completing an upload with no parts is refused', async () => {
    const start = await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/Empty.zip` });
    const { uploadId } = await start.json() as { uploadId: string };
    const res = await api('files/upload/complete', { uploadId, parts: [] });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('parts_mismatch');
    expect(await h.deliverables.head(`products/${PKG}/Empty.zip`)).toBeNull();
  });

  it('an upload older than a day is refused, can still be aborted, and stale ones are aborted when the next starts', async () => {
    const start = await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/Old.zip` });
    const { uploadId } = await start.json() as { uploadId: string };
    await h.db.prepare("UPDATE admin_uploads SET created_at = '2020-01-01T00:00:00.000Z' WHERE upload_id = ?").bind(uploadId).run();
    expect((await part(uploadId, 1, bytesOf(10))).status).toBe(409);
    await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/New.zip` });
    const row = await h.db.prepare('SELECT aborted_at FROM admin_uploads WHERE upload_id = ?').bind(uploadId).first<{ aborted_at: string | null }>();
    expect(row!.aborted_at).not.toBeNull();
  });

  it('only the admin who started an upload can continue it', async () => {
    const start = await api('files/upload/start', { bucket: 'deliverables', key: `products/${PKG}/Mine.zip` });
    const { uploadId } = await start.json() as { uploadId: string };
    await h.db.prepare("UPDATE admin_uploads SET email = 'owner@example.test' WHERE upload_id = ?").bind(uploadId).run();
    expect((await part(uploadId, 1, bytesOf(10))).status).toBe(404);
  });

  it('samples: audio only, checked by its first bytes, public URL in the answer', async () => {
    const html = await upload('samples', 'the-prize/Song.mp3', [new TextEncoder().encode('<html><script>alert(1)</script>')]);
    expect(html.status).toBe(415);
    expect((await html.json()).message).toBe(FILES_TEXT.notAudio);
    const ok = await upload('samples', 'the-prize/Song (Sample).mp3', [new TextEncoder().encode('ID3\u0004 audio bytes')]);
    expect(ok.status).toBe(200);
    expect((await ok.json()).file.url).toBe(`${SAMPLES_PUBLIC_BASE}the-prize/Song%20%28Sample%29.mp3`);
    expect((await h.samples.head('the-prize/Song (Sample).mp3'))?.httpMetadata?.contentType).toBe('audio/mpeg');
    expect(await h.deliverables.head('the-prize/Song (Sample).mp3')).toBeNull();
  });
});

describe('delete moves to the trash', () => {
  it('copies to trash/<ISO time>/<key>, checks the copy, removes the original; the listing hides the trash', async () => {
    const key = `products/${PKG}/Backdrops.zip`;
    const data = bytesOf(20000);
    await h.deliverables.put(key, data, { httpMetadata: { contentType: 'application/zip' } });
    const res = await api('files/delete', { bucket: 'deliverables', key });
    expect(res.status).toBe(200);
    const { trashKey } = await res.json() as { trashKey: string };
    expect(trashKey.startsWith('trash/')).toBe(true);
    expect(trashKey.endsWith(`/${key}`)).toBe(true);
    expect(await h.deliverables.head(key)).toBeNull();
    expect(Buffer.from((await read(h.deliverables, trashKey))!).equals(Buffer.from(data))).toBe(true);
    expect((await h.deliverables.head(trashKey))?.httpMetadata?.contentType).toBe('application/zip');
    const list = await (await get('files')).json() as any;
    expect(list.deliverables.products.find((p: any) => p.sku === PKG).files).toEqual([]);
    expect(list.deliverables.trash).toEqual([{ key: trashKey, originalKey: key, deletedAt: trashKey.split('/')[1], size: data.length }]);
    expect((await auditActions()).at(-1)).toEqual({ action: 'delete', detail: `deliverables:${key} -> ${trashKey}` });
  });

  it('a large file is streamed into the trash', async () => {
    const key = `products/${PKG}/Large.zip`;
    const data = bytesOf(9 * MiB);
    await h.deliverables.put(key, data);
    const res = await api('files/delete', { bucket: 'deliverables', key });
    expect(res.status).toBe(200);
    const { trashKey } = await res.json() as { trashKey: string };
    expect((await h.deliverables.head(trashKey))?.size).toBe(9 * MiB);
  });

  it('missing, unsafe or trash keys are refused and nothing moves', async () => {
    expect((await api('files/delete', { bucket: 'deliverables', key: `products/${PKG}/Nope.pdf` })).status).toBe(404);
    expect((await api('files/delete', { bucket: 'deliverables', key: `products/${PKG}/../x.pdf` })).status).toBe(400);
    expect((await api('files/delete', { bucket: 'deliverables', key: 'licences/ord_1/EP-2026-0001.pdf' })).status).toBe(400);
    expect((await api('files/delete', { bucket: 'deliverables', key: 'trash/2026/products/a/b.pdf' })).status).toBe(400);
    expect((await h.deliverables.list({ prefix: 'trash/' })).objects).toHaveLength(0);
  });

  it('a file that changes during the move is not deleted', async () => {
    const key = `products/${PKG}/Changing.pdf`;
    await h.deliverables.put(key, new TextEncoder().encode('%PDF v1'));
    let heads = 0;
    const racing = new Proxy(h.deliverables, {
      get(target, prop) {
        if (prop === 'head') {
          return async (k: string) => {
            if (k === key && ++heads === 2) await target.put(key, new TextEncoder().encode('%PDF v2 changed'));
            return target.head(k);
          };
        }
        const v = (target as any)[prop];
        return typeof v === 'function' ? v.bind(target) : v;
      },
    }) as R2AdminBucket;
    const r = await moveToTrash(racing, key, new Date());
    expect(r).toMatchObject({ ok: false, status: 409, error: 'changed' });
    expect(new TextDecoder().decode((await read(h.deliverables, key))!)).toBe('%PDF v2 changed');
  });

  it('samples go to the samples bucket trash', async () => {
    await h.samples.put('the-prize/Old.mp3', new TextEncoder().encode('ID3 old'));
    const res = await api('files/delete', { bucket: 'samples', key: 'the-prize/Old.mp3' });
    expect(res.status).toBe(200);
    const list = await (await get('files')).json() as any;
    expect(list.samples.folders).toEqual([]);
    expect(list.samples.trash.map((t: any) => t.originalKey)).toEqual(['the-prize/Old.mp3']);
  });
});

describe('GET /api/manage/files', () => {
  it('lists every product, the perusal mapping and the samples grouped by folder', async () => {
    await h.deliverables.put(`products/${PKG}/Script.pdf`, bytesOf(10));
    await h.deliverables.put(`products/${PKG}/.DS_Store`, bytesOf(10));
    await h.deliverables.put(`products/${PKG}/trash-me/inner.pdf`, bytesOf(10));
    await h.deliverables.put(`products/${PERUSAL.sku}/${MAPPED.file}`, bytesOf(10));
    await h.deliverables.put(`products/${PERUSAL.sku}/Unmapped - Perusal Script.pdf`, bytesOf(10));
    await h.samples.put('the-prize/2. Second (Sample).mp3', bytesOf(10));
    await h.samples.put('the-prize/10. Tenth (Sample).mp3', bytesOf(10));
    await h.samples.put('Root Song (Sample).mp3', bytesOf(10));
    await h.samples.put('the-prize/.hidden.mp3', bytesOf(10));
    const res = await get('files');
    expect(res.status).toBe(200);
    const j = await res.json() as any;
    expect(j.limits).toMatchObject({ minPartSize: 5 * MiB, maxPartSize: 50 * MiB, maxFileSize: 500 * MiB });
    expect(j.deliverables.products).toHaveLength(products.length);
    const byKind = (k: string) => j.deliverables.products.filter((p: any) => p.kind === k);
    for (const p of [...byKind('package'), ...byKind('choreography')]) expect(p).toMatchObject({ takesFiles: true, deliveredFrom: 'bucket', contentFiles: [] });
    expect(byKind('licence')[0]).toMatchObject({ takesFiles: false, deliveredFrom: 'none', files: [] });
    expect(byKind('perusal')[0]).toMatchObject({ takesFiles: false, deliveredFrom: 'perusal-mapping', files: [] });
    expect(j.deliverables.products.find((p: any) => p.sku === PKG).files.map((f: any) => f.name)).toEqual(['Script.pdf']);
    const per = j.deliverables.perusal[0];
    expect(per.files.find((f: any) => f.name === MAPPED.file).musical).toEqual({ slug: MAPPED.musical, title: MAPPED.musicalTitle });
    expect(per.unmapped).toEqual(['Unmapped - Perusal Script.pdf']);
    expect(per.missing.map((m: any) => m.file)).toEqual(PERUSAL.perusalScripts!.slice(1).map((e) => e.file));
    expect(j.samples.publicBase).toBe(SAMPLES_PUBLIC_BASE);
    expect(j.samples.folders.map((g: any) => [g.folder, g.files.map((f: any) => f.name)])).toEqual([
      ['', ['Root Song (Sample).mp3']],
      ['the-prize', ['2. Second (Sample).mp3', '10. Tenth (Sample).mp3']],
    ]);
    expect(j.samples.folders[1].files[0].url).toBe(`${SAMPLES_PUBLIC_BASE}the-prize/2.%20Second%20%28Sample%29.mp3`);
  });
});

describe('GET /api/manage/files/download', () => {
  it('streams a deliverable as an attachment; samples and unsafe keys are refused', async () => {
    const key = `products/${PKG}/Script.pdf`;
    await h.deliverables.put(key, new TextEncoder().encode('%PDF data'), { httpMetadata: { contentType: 'application/pdf' } });
    const res = await get(`files/download?bucket=deliverables&key=${encodeURIComponent(key)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-disposition')).toBe('attachment; filename="Script.pdf"');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('cache-control')).toBe('private, no-store');
    expect(await res.text()).toBe('%PDF data');
    expect((await get(`files/download?bucket=samples&key=${encodeURIComponent('a/b.mp3')}`)).status).toBe(400);
    expect((await get(`files/download?bucket=deliverables&key=${encodeURIComponent('licences/o/EP.pdf')}`)).status).toBe(400);
    expect((await get(`files/download?bucket=deliverables&key=${encodeURIComponent(`products/${PKG}/None.pdf`)}`)).status).toBe(404);
    expect((await auditActions()).map((a) => a.action)).toEqual(['download']);
  });
});

void ADMIN;
