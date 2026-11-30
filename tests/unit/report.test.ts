import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import type { D1Database } from '../../src/lib/db';
import { handleDownload } from '../../src/lib/download-handler';
import { isReportClaim, REPORT_LINK_DAYS, signToken, verifyToken } from '../../src/lib/links';
import {
  codeSpan, detectImageType, fenceBlock, handleReport, issueTitle, MAX_PER_HOUR, MAX_SCREENSHOT_BYTES, safeFileName, type ReportEnv,
} from '../../src/lib/report-handler';
import { TURNSTILE_VERIFY_URL } from '../../src/lib/turnstile';
import { resetDb } from './helpers/d1';
import { COOKIE_NAME, signSession } from '../../src/lib/admin-auth';
import { parseReportMeta } from '../../src/lib/feedback';

// The generated catalogue.json only exists after a build; tests inject the catalogue.
vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const base = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const catalogue = { ...base, contactEmail: 'settings-owner@example.test' } as Catalogue;

const GITHUB = 'https://api.github.com/repos/rdaswav/epmusic/issues';
const RESEND = 'https://api.resend.com/emails';
const SECRET = 'report-test-signing-key-0123456789abcdef';
const SITE = 'https://shop.example.test';
const GH_TOKEN = 'ghp_FAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKEFAKE';
const OWNER = 'owner@example.test';
const NOW = new Date('2026-03-04T05:06:07.000Z');

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4, 5, 6, 7, 8]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);

let db: D1Database;
let r2: { put(k: string, v: unknown, o?: unknown): Promise<unknown>; get(k: string): Promise<any>; head(k: string): Promise<any>; list(o?: unknown): Promise<{ objects: { key: string }[] }>; delete(k: string | string[]): Promise<void> };
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
}, 60000);
afterAll(async () => { await dispose?.(); });

let calls: { url: string; init: any; body: string }[] = [];
let turnstile: 'ok' | 'failed' | 'down' = 'ok';
let resend: 'ok' | 'fail' = 'ok';
let github: 'ok' | 'error' | 'throw' | 'nourl' = 'ok';
const to = (u: string) => calls.filter((c) => c.url === u);
const sentMail = () => to(RESEND).map((c) => JSON.parse(c.body) as { to: string[]; subject: string; html: string; text: string });
const issues = () => to(GITHUB).map((c) => ({ headers: c.init.headers as Record<string, string>, ...(JSON.parse(c.body) as { title: string; body: string; labels: string[] }) }));
const mockFetch = (async (url: any, init: any = {}) => {
  const u = String(url);
  calls.push({ url: u, init, body: typeof init.body === 'string' ? init.body : init.body?.toString() ?? '' });
  if (u === TURNSTILE_VERIFY_URL) {
    if (turnstile === 'down') throw new Error('network');
    return new Response(JSON.stringify({ success: turnstile === 'ok' }));
  }
  if (u === RESEND) return resend === 'ok' ? new Response(JSON.stringify({ id: 'em_1' })) : new Response('no', { status: 500 });
  if (u === GITHUB) {
    if (github === 'throw') throw new Error('network');
    if (github === 'error') return new Response(JSON.stringify({ message: 'Validation Failed' }), { status: 422 });
    if (github === 'nourl') return new Response('{}', { status: 201 });
    return new Response(JSON.stringify({ number: 7, html_url: 'https://github.com/rdaswav/epmusic/issues/7' }), { status: 201 });
  }
  throw new Error(`unexpected fetch ${u}`);
}) as typeof fetch;

const env = (over: Partial<ReportEnv> = {}): ReportEnv => ({
  DB: db, DELIVERABLES: r2 as any, TURNSTILE_SECRET_KEY: 'secret', RESEND_API_KEY: 're_test', OWNER_EMAIL: OWNER,
  GITHUB_ISSUES_TOKEN: GH_TOKEN, DOWNLOAD_SIGNING_KEY: SECRET, SITE_URL: SITE, ...over,
});

const valid: Record<string, string> = {
  type: 'design', message: 'The heading is too close to the photo.', page: '/musicals', name: 'Elisa', viewport: '390x844', 'cf-turnstile-response': 'tok',
};
const file = (bytes: Uint8Array, name = 'shot.png', type = 'image/png') => new File([bytes as BlobPart], name, { type });
function form(fields: Record<string, string | undefined>, screenshot?: File | null): FormData {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v !== undefined) fd.set(k, v);
  if (screenshot) fd.set('screenshot', screenshot);
  return fd;
}
const post = (fd: FormData | URLSearchParams, headers: Record<string, string> = {}) =>
  new Request('https://www.example.test/api/report', { method: 'POST', headers: { 'cf-connecting-ip': '203.0.113.5', ...headers }, body: fd });
const run = (req: Request, e = env()) => handleReport(req, e, { catalogue, fetch: mockFetch, now: () => NOW });
const send = (fields: Record<string, string | undefined> = valid, shot?: File | null, e = env()) => run(post(form(fields, shot)), e);
const rows = () => db.prepare('SELECT * FROM reports ORDER BY created_at').all<any>().then((r) => r.results);
const body = async (res: Response) => (await res.json()) as Record<string, any>;
const objects = async () => (await r2.list({ prefix: 'reports/' })).objects.map((o) => o.key);

beforeEach(async () => {
  await resetDb(db);
  const old = await objects();
  if (old.length) await r2.delete(old);
  calls = []; turnstile = 'ok'; resend = 'ok'; github = 'ok';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('POST /api/report: success', () => {
  it('files an issue, emails the owner and stores the row', async () => {
    const res = await send();
    expect(res.status).toBe(200);
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const j = await body(res);
    expect(j).toMatchObject({ ok: true, filed: true, emailed: true });
    expect(j.id).toMatch(/^rpt_[0-9a-f-]{36}$/);

    const [issue, ...more] = issues();
    expect(more).toEqual([]);
    expect(issue.title).toBe('[design] The heading is too close to the photo.');
    expect(issue.labels).toEqual(['from-elisa', 'design', 'status:received']);
    expect(issue.headers.authorization).toBe(`Bearer ${GH_TOKEN}`);
    expect(issue.body).toContain('The heading is too close to the photo.');
    expect(issue.body).toContain('`/musicals`');
    expect(issue.body).toContain('`390x844`');
    expect(issue.body).toContain('`Elisa`');
    expect(issue.body).toContain(`\`${j.id}\``);
    expect(issue.body).toContain('`2026-03-04T05:06:07.000Z`');
    expect(issue.body).not.toContain('Screenshot');

    const [mail, ...rest] = sentMail();
    expect(rest).toEqual([]);
    expect(mail.to).toEqual([OWNER]);
    expect(mail.subject).toBe('Site report: design');
    expect(mail.text).toContain('https://github.com/rdaswav/epmusic/issues/7');
    expect(mail.text).toContain('The heading is too close to the photo.');
    expect(mail.text).toContain('/musicals');

    const [row, ...none] = await rows();
    expect(none).toEqual([]);
    expect(row).toMatchObject({ id: j.id, type: 'design', message: valid.message, page: '/musicals', viewport: '390x844', name: 'Elisa', screenshot_key: null, issue_url: 'https://github.com/rdaswav/epmusic/issues/7', created_at: NOW.toISOString() });
  });

  it('accepts a urlencoded post without a screenshot, and optional fields left out', async () => {
    const { name: _n, viewport: _v, ...min } = valid;
    const res = await run(post(new URLSearchParams(min)));
    expect(res.status).toBe(200);
    expect(issues()[0].body).not.toContain('Viewport');
    expect(issues()[0].body).not.toContain('Name');
    expect((await rows())[0]).toMatchObject({ viewport: null, name: null });
  });

  it('every type is accepted and becomes the second label', async () => {
    for (const [i, type] of (['design', 'wording', 'order', 'broken'] as const).entries()) {
      expect((await run(post(form({ ...valid, type })), env())).status, type).toBe(200);
      expect(issues()[i].labels).toEqual(['from-elisa', type, 'status:received']);
      expect(sentMail()[i].subject).toBe(`Site report: ${type}`);
    }
  });

  it('an empty screenshot part (no file chosen) is ignored', async () => {
    const res = await send(valid, new File([], '', { type: 'application/octet-stream' }));
    expect(res.status).toBe(200);
    expect(await objects()).toEqual([]);
  });

  it('uses the settings address when OWNER_EMAIL is unset', async () => {
    await send(valid, null, env({ OWNER_EMAIL: '' }));
    expect(sentMail()[0].to).toEqual(['settings-owner@example.test']);
  });

  it('sends the GitHub request to the real API with the guarded base only for test tokens', async () => {
    await send(valid, null, env({ GITHUB_API_BASE: 'http://127.0.0.1:9' }));
    expect(to(GITHUB)).toHaveLength(1); // a real-looking token ignores the override
  });
});

describe('POST /api/report: screenshot', () => {
  it('stores it privately, links it from the issue and the email, and the link serves it for 90 days', async () => {
    const res = await send(valid, file(PNG, 'My Shot (1).PNG'));
    expect(res.status).toBe(200);
    const j = await body(res);
    const keys = await objects();
    expect(keys).toEqual([`reports/${j.id}/My_Shot_1.png`]);
    const obj = await r2.get(keys[0]);
    expect(obj.httpMetadata.contentType).toBe('image/png');
    expect(new Uint8Array(await obj.arrayBuffer())).toEqual(PNG);

    const url = /\]\((https:\/\/shop\.example\.test\/dl\/[^)]+)\)/.exec(issues()[0].body)?.[1];
    expect(url).toBeTruthy();
    expect(sentMail()[0].text).toContain(url!);
    expect((await rows())[0].screenshot_key).toBe(keys[0]);

    // The link: signed, expires in 90 days, and serves the private object through /dl/.
    const token = url!.slice(url!.lastIndexOf('/dl/') + 4);
    const v = await verifyToken(token, SECRET, Math.floor(NOW.getTime() / 1000));
    expect(v).toMatchObject({ ok: true, claims: { orderId: j.id, key: keys[0], exp: Math.floor(NOW.getTime() / 1000) + REPORT_LINK_DAYS * 86400 } });
    expect(REPORT_LINK_DAYS).toBe(90);
    const dl = await handleDownload(new Request(url!), token, { DB: db, DELIVERABLES: r2 as any, DOWNLOAD_SIGNING_KEY: SECRET }, { now: () => NOW });
    expect(dl.status).toBe(200);
    expect(dl.headers.get('content-type')).toBe('image/png');
    expect(dl.headers.get('x-content-type-options')).toBe('nosniff');
    expect(new Uint8Array(await dl.arrayBuffer())).toEqual(PNG);
    const later = new Date(NOW.getTime() + 91 * 86400 * 1000);
    expect((await handleDownload(new Request(url!), token, { DB: db, DELIVERABLES: r2 as any, DOWNLOAD_SIGNING_KEY: SECRET }, { now: () => later })).status).toBe(403);
  });

  it('never puts the token, the R2 key or the owner address in the issue', async () => {
    const j = await body(await send(valid, file(PNG)));
    const issue = issues()[0];
    const text = `${issue.title}\n${issue.body}`;
    expect(text).not.toContain(GH_TOKEN);
    expect(text).not.toContain('ghp_');
    expect(text).not.toContain(OWNER);
    expect(text).not.toContain(`reports/${j.id}`);
    expect(text).not.toContain('DELIVERABLES');
  });

  it('accepts JPEG and WebP and names them by their real type', async () => {
    await send(valid, file(JPEG, 'a.jpeg', 'image/jpeg'));
    await send(valid, file(WEBP, 'b.webp', 'image/webp'));
    expect((await objects()).map((k) => k.split('/').pop()).sort()).toEqual(['a.jpg', 'b.webp']);
  });

  it('uses the real type when the declared one is another allowed type', async () => {
    expect((await send(valid, file(JPEG, 'x.png', 'image/png'))).status).toBe(200);
    const [key] = await objects();
    expect(key.endsWith('/x.jpg')).toBe(true);
    expect((await r2.head(key)).httpMetadata.contentType).toBe('image/jpeg');
  });

  it.each([
    ['HTML named .png, declared image/png', new TextEncoder().encode('<html><script>alert(1)</script></html>'), 'x.png', 'image/png'],
    ['SVG declared as png', new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'), 'x.png', 'image/png'],
    ['GIF bytes declared as png', new TextEncoder().encode('GIF89a\x01\x00\x01\x00'), 'x.png', 'image/png'],
    ['truncated PNG signature', PNG.slice(0, 5), 'x.png', 'image/png'],
    ['RIFF that is not WebP', new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x41, 0x56, 0x45, 0, 0]), 'x.webp', 'image/webp'],
    ['real PNG bytes declared as GIF', PNG, 'x.gif', 'image/gif'],
    ['real PNG bytes declared as SVG', PNG, 'x.svg', 'image/svg+xml'],
    ['real PNG bytes with no declared type', PNG, 'x.png', ''],
    ['PDF', new TextEncoder().encode('%PDF-1.7'), 'x.pdf', 'application/pdf'],
  ])('refuses %s', async (_label, bytes, name, type) => {
    const res = await send(valid, file(bytes, name, type));
    expect(res.status).toBe(400);
    expect((await body(res)).error).toMatch(/screenshot must be a PNG, JPEG or WebP/);
    expect(calls.filter((c) => c.url !== TURNSTILE_VERIFY_URL)).toEqual([]);
    expect(await objects()).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('refuses a screenshot over 3 MB (413) and accepts one of exactly 3 MB', async () => {
    const big = new Uint8Array(MAX_SCREENSHOT_BYTES + 1); big.set(PNG);
    const res = await send(valid, file(big));
    expect(res.status).toBe(413);
    expect((await body(res)).error).toMatch(/too large/);
    expect(await objects()).toEqual([]);
    expect(to(GITHUB)).toHaveLength(0);
    const exact = new Uint8Array(MAX_SCREENSHOT_BYTES); exact.set(PNG);
    expect((await send(valid, file(exact))).status).toBe(200);
  });

  it('refuses a body whose Content-Length is far over the limit before reading it', async () => {
    const res = await run(post(form(valid), { 'content-length': String(50 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(calls).toEqual([]); // not even Turnstile
  });

  it('refuses two screenshots and a text value in the screenshot field', async () => {
    const fd = form(valid, file(PNG)); fd.append('screenshot', file(PNG, 'b.png'));
    expect((await run(post(fd))).status).toBe(400);
    const fd2 = form(valid); fd2.set('screenshot', 'not a file');
    expect((await run(post(fd2))).status).toBe(400);
  });

  it('turns a hostile file name into a safe key', () => {
    expect(safeFileName('../../etc/passwd.png', 'image/png')).toBe('passwd.png');
    expect(safeFileName('..\\..\\x y.JPG', 'image/jpeg')).toBe('x_y.jpg');
    expect(safeFileName('a/b/..', 'image/webp')).toBe('screenshot.webp');
    expect(safeFileName('.png', 'image/png')).toBe('screenshot.png');
    expect(safeFileName('a\u202eb.png', 'image/png')).toBe('a_b.png');
    expect(safeFileName('é.png', 'image/png')).toBe('screenshot.png');
    expect(safeFileName(`${'a'.repeat(200)}.png`, 'image/png').length).toBe(64);
  });

  it('detects image types from bytes only', () => {
    expect(detectImageType(PNG)).toBe('image/png');
    expect(detectImageType(JPEG)).toBe('image/jpeg');
    expect(detectImageType(WEBP)).toBe('image/webp');
    expect(detectImageType(new Uint8Array())).toBeNull();
    expect(detectImageType(new TextEncoder().encode('GIF89a'))).toBeNull();
  });

  it('fails with a retry message (500) when the bucket or the signing key is missing, and stores nothing', async () => {
    for (const e of [env({ DELIVERABLES: undefined }), env({ DOWNLOAD_SIGNING_KEY: '' }), env({ SITE_URL: '' })]) {
      const res = await send(valid, file(PNG), e);
      expect(res.status).toBe(500);
      expect((await body(res)).error).toMatch(/screenshot could not be saved/);
    }
    expect(await rows()).toEqual([]);
    expect(to(GITHUB)).toHaveLength(0);
    expect(sentMail()).toHaveLength(0);
  });

  it('fails the same way when the bucket write throws', async () => {
    const broken = { ...r2, put: async () => { throw new Error('r2 down'); } };
    const res = await send(valid, file(PNG), env({ DELIVERABLES: broken as any }));
    expect(res.status).toBe(500);
    expect(await rows()).toEqual([]);
  });
});

describe('download links for reports', () => {
  it('only serve the screenshot named by the report row', async () => {
    const j = await body(await send(valid, file(PNG)));
    const [key] = await objects();
    const exp = Math.floor(NOW.getTime() / 1000) + 3600;
    const d = (token: string) => handleDownload(new Request('https://x.test/dl/t'), token, { DB: db, DELIVERABLES: r2 as any, DOWNLOAD_SIGNING_KEY: SECRET }, { now: () => NOW });
    expect((await d(await signToken({ orderId: j.id, key, exp }, SECRET))).status).toBe(200);
    // another object in the report's folder that the row does not name
    await r2.put(`reports/${j.id}/other.png`, PNG);
    expect((await d(await signToken({ orderId: j.id, key: `reports/${j.id}/other.png`, exp }, SECRET))).status).toBe(403);
    // an id with no row
    await r2.put('reports/rpt_nope/x.png', PNG);
    expect((await d(await signToken({ orderId: 'rpt_nope', key: 'reports/rpt_nope/x.png', exp }, SECRET))).status).toBe(403);
    // a report token cannot read someone else's folder or a product file
    expect((await d(await signToken({ orderId: j.id, key: 'reports/rpt_nope/x.png', exp }, SECRET))).status).toBe(403);
    expect((await d(await signToken({ orderId: j.id, key: 'products/x/Script.pdf', exp }, SECRET))).status).toBe(403);
  });

  it('claims are recognised strictly', () => {
    expect(isReportClaim('rpt_a', 'reports/rpt_a/x.png')).toBe(true);
    expect(isReportClaim('rpt_a', 'reports/rpt_b/x.png')).toBe(false);
    expect(isReportClaim('rpt_a', 'reports/rpt_a/')).toBe(false);
    expect(isReportClaim('rpt_a', 'reports/rpt_a/sub/x.png')).toBe(false);
    expect(isReportClaim('ord_a', 'reports/ord_a/x.png')).toBe(false);
    expect(isReportClaim('rpt_a/..', 'reports/rpt_a/../x.png')).toBe(false);
  });
});

describe('POST /api/report: escaping', () => {
  const nasty = '@octocat @elisa/team please look\n# Big heading\n- [x] task\n![img](https://evil.test/x.png) <script>alert(1)</script>\n```\n~~~\n``````\nfix #1 and fixes owner/repo#2\n---\n> quote';

  it('fences the message so it cannot mention people, add headings or close the block', async () => {
    const j = await body(await send({ ...valid, message: nasty, name: '@octocat `x` ``y``', page: 'https://www.example.test/a?b=`c`' }));
    expect(j.ok).toBe(true);
    const all = issues()[0].body.split('\n');
    // C-21: the first line is the report metadata (an HTML comment GitHub does not show); the fence follows.
    expect(all[0]).toMatch(/^<!-- epmusic-report \{"id":"rpt_[0-9a-f-]+","reporter":null\} -->$/);
    const text = all.slice(1).join('\n');
    const lines = text.split('\n');
    const open = lines[0];
    expect(open).toMatch(/^`{7}text$/); // longer than the longest backtick run (6)
    const close = lines.indexOf('`'.repeat(7), 1);
    expect(close).toBeGreaterThan(0);
    // everything the visitor wrote is inside the fence, byte for byte
    expect(lines.slice(1, close).join('\n')).toBe(nasty);
    // after the fence only our own details list remains: no heading, no mention outside code spans
    const after = lines.slice(close + 1).join('\n');
    expect(after).not.toMatch(/^#/m);
    expect(after.replace(/(`+)[\s\S]*?\1/g, '')).not.toContain('@');
    expect(after).toContain('- Name: ``` @octocat `x` ``y`` ```');
    expect(after).toContain('- Name:');
  });

  it('keeps the title on one line and defuses @', async () => {
    await send({ ...valid, message: `@someone\n\n# not a heading\r\n${'x'.repeat(200)}` });
    const { title } = issues()[0];
    expect(title).not.toMatch(/[\r\n]/);
    expect(title.startsWith('[design] @​someone # not a heading ')).toBe(true);
    expect(Array.from(title.replace('[design] ', '').replace(/​/g, '')).length).toBeLessThanOrEqual(70);
  });

  it('escapes the email body for HTML and keeps the subject free of visitor text', async () => {
    await send({ ...valid, message: '<img src=x onerror=alert(1)> & "quotes"', name: '<b>Bold</b>' });
    const mail = sentMail()[0];
    expect(mail.subject).toBe('Site report: design');
    expect(mail.html).toContain('&lt;img src=x onerror=alert(1)&gt; &amp; &quot;quotes&quot;');
    expect(mail.html).not.toContain('<img');
    expect(mail.html).not.toContain('<b>Bold</b>');
  });

  it('helpers: codeSpan and fenceBlock', () => {
    expect(codeSpan('a')).toBe('`a`');
    expect(codeSpan('a`b')).toBe('``a`b``');
    expect(codeSpan('`a')).toBe('`` `a ``');
    expect(fenceBlock('x')).toBe('```text\nx\n```');
    expect(fenceBlock('```')).toBe('````text\n```\n````');
    expect(fenceBlock('~~~~~')).toBe('``````text\n~~~~~\n``````');
    expect(issueTitle('wording', '  a   b\n c ')).toBe('[wording] a b c');
  });
});

describe('POST /api/report: GitHub and Resend failures', () => {
  it('without GITHUB_ISSUES_TOKEN the report is stored and emailed, and the answer says it was not filed', async () => {
    const res = await send(valid, file(PNG), env({ GITHUB_ISSUES_TOKEN: undefined }));
    expect(res.status).toBe(200);
    const j = await body(res);
    expect(j).toMatchObject({ ok: true, filed: false, emailed: true });
    expect(j.message).toMatch(/not filed as an issue/);
    expect(to(GITHUB)).toHaveLength(0);
    const mail = sentMail()[0];
    expect(mail.text).toContain('no GitHub token is set');
    expect(mail.text).toContain('/dl/'); // the screenshot link still goes to the owner
    expect(await rows()).toHaveLength(1);
    expect((await rows())[0].issue_url).toBeNull();
    expect(await objects()).toHaveLength(1);
  });

  it.each(['error', 'throw', 'nourl'] as const)('GitHub failing (%s) still stores and emails', async (mode) => {
    github = mode;
    const res = await send();
    expect(res.status).toBe(200);
    const j = await body(res);
    expect(j).toMatchObject({ ok: true, emailed: true, filed: mode === 'nourl' });
    expect(sentMail()).toHaveLength(1);
    if (mode !== 'nourl') {
      expect(j.message).toMatch(/not filed as an issue/);
      expect(sentMail()[0].text).toContain('GitHub returned an error');
    }
    expect(await rows()).toHaveLength(1);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(GH_TOKEN);
  });

  it('Resend failing after the issue was filed still succeeds (emailed: false)', async () => {
    resend = 'fail';
    const res = await send();
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ ok: true, filed: true, emailed: false });
  });

  it('GitHub failing and Resend failing gives 502 so the visitor retries; the row is kept', async () => {
    github = 'error'; resend = 'fail';
    const res = await send();
    expect(res.status).toBe(502);
    const j = await body(res);
    expect(j.ok).toBe(false);
    expect(j.error).toMatch(/could not be sent/);
    expect(await rows()).toHaveLength(1);
  });

  it('no GitHub token and Resend failing gives 502', async () => {
    resend = 'fail';
    expect((await send(valid, null, env({ GITHUB_ISSUES_TOKEN: '' }))).status).toBe(502);
  });

  it('GitHub token only (no Resend key): filed, not emailed, success', async () => {
    const res = await send(valid, null, env({ RESEND_API_KEY: '' }));
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ ok: true, filed: true, emailed: false });
  });

  it('a D1 failure does not stop the notification, and a total failure is reported', async () => {
    const broken = { prepare: () => { throw new Error('d1 down'); }, batch: async () => { throw new Error('d1 down'); } } as unknown as D1Database;
    // the rate limiter needs D1, so a dead D1 is a 500 before any work
    expect((await send(valid, null, env({ DB: broken }))).status).toBe(500);
    // only the reports table missing: notification still goes out
    await db.prepare('DROP TABLE reports').run();
    const res = await send();
    expect(res.status).toBe(200);
    expect(await body(res)).toMatchObject({ ok: true, filed: true, emailed: true });
  });
});

describe('POST /api/report: checks before the work', () => {
  it('refuses other methods', async () => {
    const res = await handleReport(new Request('https://www.example.test/api/report'), env(), { fetch: mockFetch });
    expect(res.status).toBe(405);
    expect(res.headers.get('allow')).toBe('POST');
  });

  it('config: no Turnstile secret, or neither GitHub nor Resend, gives 500 and no calls', async () => {
    expect((await send(valid, null, env({ TURNSTILE_SECRET_KEY: '' }))).status).toBe(500);
    expect((await send(valid, null, env({ GITHUB_ISSUES_TOKEN: '', RESEND_API_KEY: '' }))).status).toBe(500);
    expect(calls).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('an unreadable body gives 400', async () => {
    const res = await run(new Request('https://www.example.test/api/report', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"type":"design"}' }));
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('Turnstile failing gives 400, a missing token 400, an unreachable Turnstile 503; nothing is stored or sent', async () => {
    turnstile = 'failed';
    expect((await send()).status).toBe(400);
    turnstile = 'ok';
    const { 'cf-turnstile-response': _t, ...noToken } = valid;
    expect((await send(noToken)).status).toBe(400);
    turnstile = 'down';
    expect((await send()).status).toBe(503);
    expect(calls.filter((c) => c.url !== TURNSTILE_VERIFY_URL)).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('Turnstile is checked before validation', async () => {
    turnstile = 'failed';
    expect((await send({ ...valid, type: 'nope' })).status).toBe(400);
    expect((await body(await send({ ...valid, type: 'nope' }))).error).toMatch(/Verification failed/);
  });

  it.each([
    ['unknown type', { type: 'other' }],
    ['no type', { type: undefined }],
    ['no message', { message: undefined }],
    ['blank message', { message: '  \n ' }],
    ['message over 4000', { message: 'x'.repeat(4001) }],
    ['control character in message', { message: 'a\u0000b' }],
    ['no page', { page: undefined }],
    ['page over 300', { page: `/${'a'.repeat(300)}` }],
    ['page not a path or URL', { page: 'musicals' }],
    ['page protocol-relative', { page: '//evil.test/x' }],
    ['page javascript URL', { page: 'javascript:alert(1)' }],
    ['page with a line break', { page: '/a\nb' }],
    ['name over 100', { name: 'x'.repeat(101) }],
    ['name with a line break', { name: 'a\r\nb' }],
    ['viewport not WxH', { viewport: '390 x 844' }],
    ['viewport too long', { viewport: '123456x7' }],
  ] as [string, Record<string, string | undefined>][])('validation: %s gives 400 and nothing is stored or sent', async (_label, bad) => {
    const res = await send({ ...valid, ...bad });
    expect(res.status).toBe(400);
    expect((await body(res)).ok).toBe(false);
    expect(calls.filter((c) => c.url !== TURNSTILE_VERIFY_URL)).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('limits do not bite at the boundary', async () => {
    const res = await send({ ...valid, message: 'x'.repeat(4000), page: `/${'a'.repeat(299)}`, name: 'n'.repeat(100), viewport: '10000x10000' });
    expect(res.status).toBe(200);
    expect(issues()[0].title).toBe(`[design] ${'x'.repeat(70)}`);
  });

  it('accepts a full URL as the page', async () => {
    expect((await send({ ...valid, page: 'https://www.epmusic.com.au/musicals?x=1#top' })).status).toBe(200);
  });

  it('rate limits per IP with 429 and does not count other IPs', async () => {
    for (let i = 0; i < MAX_PER_HOUR; i++) expect((await send()).status).toBe(200);
    const res = await send();
    expect(res.status).toBe(429);
    expect(res.headers.get('retry-after')).toBe('3600');
    expect(issues()).toHaveLength(MAX_PER_HOUR);
    expect((await run(post(form(valid), { 'cf-connecting-ip': '203.0.113.99' }))).status).toBe(200);
  });

  it('invalid posts do not use up the allowance', async () => {
    for (let i = 0; i < MAX_PER_HOUR + 2; i++) expect((await send({ ...valid, type: 'x' })).status).toBe(400);
    expect((await send()).status).toBe(200);
  });
});

// ---------------------------------------------------------------- C-21: the reporter

describe('POST /api/report: the signed-in reporter (C-21)', () => {
  const ADMIN_SECRET = 'manage-session-secret-0123456789-abcdefghij';
  const ELISA = 'elisa@example.test';
  const adminEnv = (over: Partial<ReportEnv> = {}) => env({ ADMIN_EMAILS: `${ELISA}, ${OWNER}`, ADMIN_SESSION_SECRET: ADMIN_SECRET, ...over });
  async function cookieFor(email: string, o: { revoked?: boolean; secret?: string } = {}) {
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(o.secret ?? ADMIN_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const iat = Math.floor(NOW.getTime() / 1000);
    const sid = `sid${'x'.repeat(19)}${Math.random().toString(36).slice(2, 8)}`;
    await db.prepare('INSERT INTO admin_sessions (sid, email, created_at, expires_at, revoked_at) VALUES (?, ?, ?, ?, ?)')
      .bind(sid, email, NOW.toISOString(), new Date((iat + 3600) * 1000).toISOString(), o.revoked ? NOW.toISOString() : null).run();
    return `${COOKIE_NAME}=${await signSession(key, { sid, email, iat, exp: iat + 3600 })}`;
  }
  let ip = 0;
  // A fresh address each time: these tests send more than the hourly allowance from one address.
  const sendAs = async (cookie: string | null, e = adminEnv()) =>
    run(post(form(valid), { 'cf-connecting-ip': `198.51.100.${++ip}`, ...(cookie ? { cookie } : {}) }), e);

  it('records her address in the issue (first line and details) and the owner email, and sends her the receipt from Claude', async () => {
    const res = await sendAs(await cookieFor(ELISA));
    const j = await body(res);
    expect(j).toMatchObject({ ok: true, filed: true, tracked: true, reference: '#7' });
    const issue = issues()[0]!;
    expect(parseReportMeta(issue.body)).toEqual({ id: j.id, reporter: ELISA });
    expect(issue.body).toContain(`- Reporter email: \`${ELISA}\``);
    const [owner, receipt] = sentMail();
    expect(owner!.to).toEqual([OWNER]);
    expect(owner!.text).toContain(`Reporter email: ${ELISA}`);
    expect(receipt!.to).toEqual([ELISA]);
    expect(receipt!.subject).toBe('Your report #7 has arrived');
    expect(receipt!.text).toContain('this is Claude, the AI assistant');
    expect(receipt!.text).toContain(`${SITE}/manage/#reports`);
    expect((receipt as any).from).toBe('"Claude, the EPmusic website assistant (AI)" <orders@epmusic.com.au>');
    expect(receipt!.text + receipt!.html).not.toMatch(/github/i);
    const a = await db.prepare("SELECT email, detail FROM admin_audit WHERE action = 'status-email'").all<any>();
    expect(a.results).toEqual([{ email: ELISA, detail: `${j.id} #7 received` }]);
  });

  it('an anonymous report, a forged, ended or foreign session records nobody and sends no receipt', async () => {
    const forged = await cookieFor(ELISA, { secret: 'another-secret-0123456789-abcdefghijklmnop' });
    const ended = await cookieFor(ELISA, { revoked: true });
    const removed = await cookieFor('former@example.test');
    for (const c of [null, forged, ended, removed, `${COOKIE_NAME}=garbage`]) {
      calls = [];
      const j = await body(await sendAs(c));
      expect(j).toMatchObject({ ok: true, tracked: false });
      expect(parseReportMeta(issues()[0]!.body)!.reporter).toBeNull();
      expect(sentMail().map((m) => m.to[0])).toEqual([OWNER]);
    }
    // Without the admin secrets a cookie is simply ignored.
    calls = [];
    expect(await body(await sendAs(await cookieFor(ELISA), env()))).toMatchObject({ ok: true, tracked: false });
  });

  it('a failed receipt does not fail the report', async () => {
    const cookie = await cookieFor(ELISA);
    let n = 0;
    const flaky = (async (url: any, init: any) => (String(url) === RESEND && ++n === 2 ? new Response('no', { status: 500 }) : mockFetch(url, init))) as typeof fetch;
    const res = await handleReport(post(form(valid), { cookie }), adminEnv(), { catalogue, fetch: flaky, now: () => NOW });
    expect(await body(res)).toMatchObject({ ok: true, emailed: true, tracked: true });
  });
});
