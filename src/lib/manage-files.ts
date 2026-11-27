// Files API for the client's administration (C-16). Two buckets:
//   deliverables  the PRIVATE bucket (binding DELIVERABLES): product files at products/<sku>/<name>
//                 for package and choreography products, and perusal PDFs at products/<perusal sku>/<name>.pdf
//   samples       the PUBLIC bucket epmusic-samples (binding SAMPLES): <folder>/<name>.(mp3|m4a|wav),
//                 served by R2 at SAMPLES_PUBLIC_BASE
// Uploads are R2 multipart uploads through the binding: start -> part (raw bytes, one request per part)
// -> complete, or abort. Parts are 5 MiB to 50 MiB, all the same size except the last (R2's rule), at most
// 100 parts and 500 MiB per file; one part of any size up to 50 MiB is a small file. 50 MiB keeps every
// request well under the Workers request body limit (100 MB on the Free and Pro plans).
// An existing key is only overwritten with `replace: true` (else 409), and the old version is first
// copied to trash/. Delete never erases: the object is copied to trash/<ISO time>/<key> in the same
// bucket, the copy is checked, then the original is deleted. Listings never show trash/.
import { getCatalogue, type Catalogue, type CatalogueProduct } from './catalogue';
import { audit, fail, json, readJson, type AdminEnv } from './admin-auth';
import { contentDisposition } from './download-handler';
import { normaliseFileKey, PRODUCT_PREFIX } from './file-key.mjs';
import { clearListingCache, isHiddenName, listProductFiles, takesFiles, usesListing, type ListedFile } from './product-files';
import type { R2AdminBucket, R2Object, R2UploadedPart } from './r2';
import { hasBody } from './r2';

export const SAMPLES_PUBLIC_BASE = 'https://pub-16b9d50d6d1043efb84af75044c791e2.r2.dev/';
export const MiB = 1024 * 1024;
export const MIN_PART_BYTES = 5 * MiB;
export const MAX_PART_BYTES = 50 * MiB;
export const RECOMMENDED_PART_BYTES = 10 * MiB;
export const MAX_FILE_BYTES = 500 * MiB;
export const MAX_PARTS = 100;
export const MAX_NAME_CHARS = 200;
/** Open uploads older than this are refused, and aborted when the next upload starts. */
export const UPLOAD_MAX_AGE_SECONDS = 24 * 3600;
/** Objects up to this size are copied to trash through memory; larger ones are streamed. */
const BUFFER_COPY_BYTES = 8 * MiB;
export const TRASH_PREFIX = 'trash/';
const MAX_KEY_BYTES = 1024;

export type BucketName = 'deliverables' | 'samples';

/** Allowed extensions: the type stored on the object, and the types a browser may claim for it. */
export const FILE_TYPES: Record<string, { type: string; accept: string[] }> = {
  pdf: { type: 'application/pdf', accept: ['application/pdf', 'application/x-pdf'] },
  docx: { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', accept: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'] },
  doc: { type: 'application/msword', accept: ['application/msword'] },
  zip: { type: 'application/zip', accept: ['application/zip', 'application/x-zip-compressed', 'application/x-zip', 'multipart/x-zip'] },
  mp3: { type: 'audio/mpeg', accept: ['audio/mpeg', 'audio/mp3', 'audio/mpeg3', 'audio/x-mpeg-3'] },
  m4a: { type: 'audio/mp4', accept: ['audio/mp4', 'audio/x-m4a', 'audio/m4a'] },
  mp4: { type: 'video/mp4', accept: ['video/mp4'] },
  mov: { type: 'video/quicktime', accept: ['video/quicktime'] },
  png: { type: 'image/png', accept: ['image/png'] },
  jpg: { type: 'image/jpeg', accept: ['image/jpeg', 'image/pjpeg'] },
  jpeg: { type: 'image/jpeg', accept: ['image/jpeg', 'image/pjpeg'] },
  webp: { type: 'image/webp', accept: ['image/webp'] },
  txt: { type: 'text/plain; charset=utf-8', accept: ['text/plain'] },
  wav: { type: 'audio/wav', accept: ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave'] },
};
export const DELIVERABLE_EXTENSIONS = ['pdf', 'docx', 'doc', 'zip', 'mp3', 'm4a', 'mp4', 'mov', 'png', 'jpg', 'jpeg', 'webp', 'txt'] as const;
export const PERUSAL_EXTENSIONS = ['pdf'] as const;
export const SAMPLE_EXTENSIONS = ['mp3', 'm4a', 'wav'] as const;

/** Messages for the /manage/ Files page (new wording, needs the client's approval; DECISIONS.md [C-16]). */
export const FILES_TEXT = {
  badBucket: 'Unknown bucket.',
  badKey: 'That file name or place is not allowed.',
  badName: 'File names must be 1 to 200 characters, with no slashes, no "..", and must not start with a dot or underscore.',
  badType: 'This type of file cannot be uploaded here.',
  typeMismatch: 'The file type does not match its name.',
  notAudio: 'This file does not look like an MP3, M4A or WAV recording.',
  noFiles: 'This product does not take uploaded files.',
  exists: 'A file with this name already exists. Choose Replace to overwrite it.',
  tooLarge: 'The file is too large (the limit is 500 MB).',
  partSize: 'Each part must be 5 MB to 50 MB, all the same size except the last.',
  lengthRequired: 'The part has no length.',
  uploadUnknown: 'This upload is not known or has finished. Please start again.',
  uploadExpired: 'This upload is too old. Please start again.',
  partsMismatch: 'The parts do not match what was uploaded. Please start again.',
  missing: 'That file is not there any more.',
  changed: 'The file changed while it was being moved. Please try again.',
  trashFailed: 'The file could not be moved to the trash. Nothing was deleted.',
  unavailable: 'File storage is not available right now.',
  uploaded: 'Uploaded.',
  replaced: 'Replaced. The old version is in the trash.',
  deleted: 'Moved to the trash.',
  aborted: 'Upload cancelled.',
} as const;

export interface FilesEnv extends AdminEnv {
  DELIVERABLES?: R2AdminBucket;
  SAMPLES?: R2AdminBucket;
}
export interface FilesDeps { catalogue?: Catalogue; now?: () => Date }

const bucketOf = (env: FilesEnv, name: BucketName) => (name === 'deliverables' ? env.DELIVERABLES : env.SAMPLES);
const isBucketName = (v: unknown): v is BucketName => v === 'deliverables' || v === 'samples';
const enc = new TextEncoder();

// ---------------------------------------------------------------- names and keys

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
/** Bidirectional overrides and isolates (U+202A-202E, U+2066-2069) can disguise an extension. */
const BIDI = /[‪-‮⁦-⁩]/;

/** Null when a single file name is acceptable for an upload, else the reason (FILES_TEXT). */
export function fileNameProblem(name: unknown): string | null {
  if (typeof name !== 'string') return FILES_TEXT.badName;
  const chars = Array.from(name).length;
  if (chars < 1 || chars > MAX_NAME_CHARS) return FILES_TEXT.badName;
  if (name !== name.trim() || name.includes('/') || name.includes('\\') || name.includes('..')) return FILES_TEXT.badName;
  if (CONTROL.test(name) || BIDI.test(name)) return FILES_TEXT.badName;
  if (isHiddenName(name)) return FILES_TEXT.badName;
  return null;
}

export const extensionOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

const SAMPLE_FOLDER = /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;

export type KeyCheck =
  | { ok: true; bucket: BucketName; key: string; name: string; ext: string; contentType: string; sku?: string; folder?: string }
  | { ok: false; status: number; error: string; message: string };

const bad = (message: string, status = 400, error = 'bad_key'): KeyCheck => ({ ok: false, status, error, message });

/** The product a deliverables key belongs to, with the extensions it accepts; null when it takes no uploads. */
function uploadTarget(catalogue: Catalogue, sku: string): { product: CatalogueProduct; exts: readonly string[] } | null {
  if (!Object.hasOwn(catalogue.products, sku)) return null;
  const product = catalogue.products[sku];
  if (takesFiles(product)) return { product, exts: DELIVERABLE_EXTENSIONS };
  if (product.kind === 'perusal') return { product, exts: PERUSAL_EXTENSIONS };
  return null;
}

/**
 * Validates an upload target. deliverables: products/<package, choreography or perusal sku>/<name>
 * (perusal: PDF only), with normaliseFileKey's rules on top of the name rules. samples:
 * <folder>/<name>.(mp3|m4a|wav), folder = lower-case letters, digits and hyphens.
 */
export function checkUploadKey(bucket: unknown, key: unknown, catalogue: Catalogue): KeyCheck {
  if (!isBucketName(bucket)) return bad(FILES_TEXT.badBucket, 400, 'bad_bucket');
  if (typeof key !== 'string' || !key || enc.encode(key).length > MAX_KEY_BYTES - 64) return bad(FILES_TEXT.badKey);
  const parts = key.split('/');
  if (parts.length !== (bucket === 'deliverables' ? 3 : 2)) return bad(FILES_TEXT.badKey);
  const name = parts[parts.length - 1];
  const nameProblem = fileNameProblem(name);
  if (nameProblem) return bad(nameProblem);
  const ext = extensionOf(name);
  if (bucket === 'deliverables') {
    if (`${parts[0]}/` !== PRODUCT_PREFIX) return bad(FILES_TEXT.badKey);
    const target = uploadTarget(catalogue, parts[1]);
    if (!target) return bad(FILES_TEXT.noFiles, 400, 'no_files');
    if (normaliseFileKey(parts[1], name) !== key) return bad(FILES_TEXT.badKey);
    if (!target.exts.includes(ext)) return bad(FILES_TEXT.badType, 415, 'bad_type');
    return { ok: true, bucket, key, name, ext, contentType: FILE_TYPES[ext].type, sku: parts[1] };
  }
  const folder = parts[0];
  if (!SAMPLE_FOLDER.test(folder) || `${folder}/` === TRASH_PREFIX) return bad(FILES_TEXT.badKey);
  if (!(SAMPLE_EXTENSIONS as readonly string[]).includes(ext)) return bad(FILES_TEXT.badType, 415, 'bad_type');
  return { ok: true, bucket, key, name, ext, contentType: FILE_TYPES[ext].type, folder };
}

/** A browser-declared type is fine when empty, generic, or one of the extension's types. */
export function declaredTypeMatches(declared: unknown, ext: string): boolean {
  if (declared === undefined || declared === null || declared === '') return true;
  if (typeof declared !== 'string') return false;
  const t = declared.split(';')[0].trim().toLowerCase();
  return t === '' || t === 'application/octet-stream' || (FILE_TYPES[ext]?.accept ?? []).includes(t);
}

/**
 * A key the admin may delete or download: an existing visible file. deliverables: directly in a
 * catalogue product's folder (products/<sku>/<name>, normaliseFileKey-safe). samples: <folder>/<name>
 * or a file at the root, never under trash/.
 */
export function checkExistingKey(bucket: unknown, key: unknown, catalogue: Catalogue): KeyCheck {
  if (!isBucketName(bucket)) return bad(FILES_TEXT.badBucket, 400, 'bad_bucket');
  if (typeof key !== 'string' || !key || enc.encode(key).length > MAX_KEY_BYTES - 64 || key.startsWith(TRASH_PREFIX)) return bad(FILES_TEXT.badKey);
  const parts = key.split('/');
  const name = parts[parts.length - 1];
  if (parts.some((p) => !p || p === '.' || p === '..' || CONTROL.test(p) || p.includes('\\')) || isHiddenName(name)) return bad(FILES_TEXT.badKey);
  const ext = extensionOf(name);
  if (bucket === 'deliverables') {
    if (parts.length !== 3 || `${parts[0]}/` !== PRODUCT_PREFIX || !Object.hasOwn(catalogue.products, parts[1])) return bad(FILES_TEXT.badKey);
    if (normaliseFileKey(parts[1], name) !== key) return bad(FILES_TEXT.badKey);
    return { ok: true, bucket, key, name, ext, contentType: FILE_TYPES[ext]?.type ?? 'application/octet-stream', sku: parts[1] };
  }
  if (parts.length > 2) return bad(FILES_TEXT.badKey);
  return { ok: true, bucket, key, name, ext, contentType: FILE_TYPES[ext]?.type ?? 'application/octet-stream', folder: parts.length === 2 ? parts[0] : '' };
}

/** First bytes of a sample must be the claimed audio format (the samples bucket is public). */
export function looksLikeAudio(ext: string, b: Uint8Array): boolean {
  const ascii = (from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
  if (ext === 'mp3') return (b.length >= 3 && ascii(0, 3) === 'ID3') || (b.length >= 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
  if (ext === 'm4a') return b.length >= 8 && ascii(4, 8) === 'ftyp';
  if (ext === 'wav') return b.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WAVE';
  return false;
}

/** Public URL of a sample: every path segment percent-encoded, including ' ( ) ! * (as the content links are). */
export function samplePublicUrl(key: string): string {
  const seg = (s: string) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return SAMPLES_PUBLIC_BASE + key.split('/').map(seg).join('/');
}

export const trashKeyFor = (key: string, now: Date) => `${TRASH_PREFIX}${now.toISOString()}/${key}`;

// ---------------------------------------------------------------- trash

export type TrashResult = { ok: true; trashKey: string; copied: R2Object } | { ok: false; status: number; error: string; message: string };

/** Copies `source` (as read) to a fresh trash key and checks the copy's size. Never deletes anything. */
async function copyToTrash(bucket: R2AdminBucket, key: string, source: R2Object, now: Date): Promise<TrashResult> {
  const trashKey = trashKeyFor(key, now);
  if (enc.encode(trashKey).length > MAX_KEY_BYTES) return { ok: false, status: 400, error: 'bad_key', message: FILES_TEXT.badKey };
  if (await bucket.head(trashKey)) return { ok: false, status: 409, error: 'changed', message: FILES_TEXT.changed };
  try {
    const obj = await bucket.get(key, { onlyIf: { etagMatches: source.etag } });
    if (!obj) return { ok: false, status: 404, error: 'missing', message: FILES_TEXT.missing };
    if (!hasBody(obj)) return { ok: false, status: 409, error: 'changed', message: FILES_TEXT.changed };
    const meta = { httpMetadata: obj.httpMetadata?.contentType ? { contentType: obj.httpMetadata.contentType } : undefined };
    const body = obj.size <= BUFFER_COPY_BYTES ? new Uint8Array(await new Response(obj.body).arrayBuffer()) : obj.body;
    await bucket.put(trashKey, body, meta);
    const copied = await bucket.head(trashKey);
    if (!copied || copied.size !== source.size) return { ok: false, status: 500, error: 'trash_failed', message: FILES_TEXT.trashFailed };
    return { ok: true, trashKey, copied };
  } catch (e) {
    console.log(JSON.stringify({ src: 'manage', outcome: 'trash_copy_failed', error: (e as Error).message }));
    return { ok: false, status: 500, error: 'trash_failed', message: FILES_TEXT.trashFailed };
  }
}

/** Moves an object to trash/<ISO time>/<key>: copy, check the copy, check the original did not change, delete it. */
export async function moveToTrash(bucket: R2AdminBucket, key: string, now: Date): Promise<TrashResult> {
  const head = await bucket.head(key);
  if (!head) return { ok: false, status: 404, error: 'missing', message: FILES_TEXT.missing };
  const copy = await copyToTrash(bucket, key, head, now);
  if (!copy.ok) return copy;
  const again = await bucket.head(key);
  if (!again || again.etag !== head.etag) return { ok: false, status: 409, error: 'changed', message: FILES_TEXT.changed };
  await bucket.delete(key);
  return copy;
}

// ---------------------------------------------------------------- listing (GET /api/manage/files)

interface TrashItem { key: string; originalKey: string; deletedAt: string; size: number }

async function listTrash(bucket: R2AdminBucket, max = 500): Promise<TrashItem[]> {
  const out: TrashItem[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: TRASH_PREFIX, cursor, limit: 1000 });
    for (const o of page.objects) {
      const rest = o.key.slice(TRASH_PREFIX.length);
      const i = rest.indexOf('/');
      if (i < 1) continue;
      out.push({ key: o.key, originalKey: rest.slice(i + 1), deletedAt: rest.slice(0, i), size: o.size });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < max);
  return out.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : a.deletedAt > b.deletedAt ? -1 : 0)).slice(0, max);
}

async function listSamples(bucket: R2AdminBucket, max = 5000) {
  const groups = new Map<string, (ListedFile & { url: string })[]>();
  let cursor: string | undefined;
  let n = 0;
  do {
    const page = await bucket.list({ cursor, limit: 1000 });
    for (const o of page.objects) {
      if (o.key.startsWith(TRASH_PREFIX)) continue;
      const parts = o.key.split('/');
      if (parts.length > 2 || parts.some((p) => !p || isHiddenName(p))) continue;
      const folder = parts.length === 2 ? parts[0] : '';
      const name = parts[parts.length - 1];
      if (!groups.has(folder)) groups.set(folder, []);
      groups.get(folder)!.push({ key: o.key, name, size: o.size, uploaded: new Date(o.uploaded).toISOString(), url: samplePublicUrl(o.key) });
      n++;
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && n < max);
  const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });
  return [...groups.entries()]
    .sort(([a], [b]) => collator.compare(a, b))
    .map(([folder, files]) => ({ folder, files: files.sort((x, y) => collator.compare(x.name, y.name)) }));
}

export const uploadLimits = () => ({
  minPartSize: MIN_PART_BYTES, maxPartSize: MAX_PART_BYTES, recommendedPartSize: RECOMMENDED_PART_BYTES,
  maxFileSize: MAX_FILE_BYTES, maxParts: MAX_PARTS, maxNameLength: MAX_NAME_CHARS,
  extensions: { deliverables: [...DELIVERABLE_EXTENSIONS], perusal: [...PERUSAL_EXTENSIONS], samples: [...SAMPLE_EXTENSIONS] },
});

export async function handleListFiles(env: FilesEnv, deps: FilesDeps = {}): Promise<Response> {
  const d = env.DELIVERABLES;
  const s = env.SAMPLES;
  if (!d || !s) return fail('unavailable', FILES_TEXT.unavailable, 503);
  const catalogue = deps.catalogue ?? getCatalogue();
  const products = [];
  const perusal = [];
  for (const p of Object.values(catalogue.products)) {
    const listed = takesFiles(p) || p.kind === 'perusal' ? await listProductFiles(d, p.sku) : [];
    products.push({
      sku: p.sku, name: p.name, kind: p.kind, takesFiles: takesFiles(p),
      deliveredFrom: takesFiles(p) ? (usesListing(p) ? 'bucket' : 'content-list') : p.kind === 'perusal' ? 'perusal-mapping' : 'none',
      contentFiles: takesFiles(p) && !usesListing(p) ? [...p.files] : [],
      files: takesFiles(p) ? listed : [],
    });
    if (p.kind === 'perusal') {
      const mapping = p.perusalScripts ?? [];
      const byKey = new Map(mapping.map((e) => [normaliseFileKey(p.sku, e.file), e]));
      perusal.push({
        sku: p.sku, name: p.name,
        files: listed.map((f) => {
          const e = byKey.get(f.key);
          return { ...f, musical: e ? { slug: e.musical, title: e.musicalTitle } : null };
        }),
        unmapped: listed.filter((f) => !byKey.has(f.key)).map((f) => f.name),
        missing: mapping.filter((e) => !listed.some((f) => f.key === normaliseFileKey(p.sku, e.file)))
          .map((e) => ({ musical: e.musical, title: e.musicalTitle, file: e.file })),
      });
    }
  }
  return json({
    ok: true,
    limits: uploadLimits(),
    deliverables: { products, perusal, trash: await listTrash(d) },
    samples: { publicBase: SAMPLES_PUBLIC_BASE, folders: await listSamples(s), trash: await listTrash(s) },
  });
}

// ---------------------------------------------------------------- uploads

interface UploadRow {
  upload_id: string; bucket: BucketName; object_key: string; content_type: string; replace: number; email: string;
  created_at: string; completed_at: string | null; aborted_at: string | null;
}
interface PartRow { part_number: number; size: number; etag: string }

const UPLOAD_ID_RE = /^[\x21-\x7e]{1,1024}$/;

async function openUpload(env: FilesEnv, uploadId: unknown, email: string, now: Date): Promise<UploadRow | Response> {
  if (typeof uploadId !== 'string' || !UPLOAD_ID_RE.test(uploadId)) return fail('bad_request', FILES_TEXT.uploadUnknown, 400);
  const row = await env.DB.prepare('SELECT * FROM admin_uploads WHERE upload_id = ?').bind(uploadId).first<UploadRow>();
  if (!row || row.email !== email || row.completed_at || row.aborted_at) return fail('upload_unknown', FILES_TEXT.uploadUnknown, 404);
  if (now.getTime() - Date.parse(row.created_at) > UPLOAD_MAX_AGE_SECONDS * 1000) return fail('upload_expired', FILES_TEXT.uploadExpired, 409);
  return row;
}

/** Aborts a few uploads left open for more than a day (best effort; R2's own lifecycle rule is the backstop). */
async function abortStale(env: FilesEnv, now: Date): Promise<void> {
  const before = new Date(now.getTime() - UPLOAD_MAX_AGE_SECONDS * 1000).toISOString();
  const stale = await env.DB.prepare(
    'SELECT * FROM admin_uploads WHERE completed_at IS NULL AND aborted_at IS NULL AND created_at < ? LIMIT 5',
  ).bind(before).all<UploadRow>();
  for (const u of stale.results) {
    try { await bucketOf(env, u.bucket)?.resumeMultipartUpload(u.object_key, u.upload_id).abort(); } catch { /* already gone */ }
    await env.DB.prepare('UPDATE admin_uploads SET aborted_at = ? WHERE upload_id = ?').bind(now.toISOString(), u.upload_id).run();
  }
}

const auditKey = (bucket: BucketName, key: string) => `${bucket}:${key}`;

function invalidate(env: FilesEnv, bucket: BucketName, key: string) {
  if (bucket !== 'deliverables' || !env.DELIVERABLES) return;
  const sku = key.split('/')[1];
  clearListingCache(env.DELIVERABLES, sku);
}

/** POST /api/manage/files/upload/start {bucket, key, contentType?, size?, replace?} */
export async function handleUploadStart(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', FILES_TEXT.badKey, 413);
  const catalogue = deps.catalogue ?? getCatalogue();
  const now = deps.now?.() ?? new Date();
  const k = checkUploadKey(body.bucket, body.key, catalogue);
  if (!k.ok) return fail(k.error, k.message, k.status);
  if (!declaredTypeMatches(body.contentType, k.ext)) return fail('type_mismatch', FILES_TEXT.typeMismatch, 415);
  if (body.size !== undefined && (!Number.isInteger(body.size) || (body.size as number) < 0)) return fail('bad_request', FILES_TEXT.tooLarge, 400);
  if (typeof body.size === 'number' && body.size > MAX_FILE_BYTES) return fail('too_large', FILES_TEXT.tooLarge, 413);
  if (body.replace !== undefined && typeof body.replace !== 'boolean') return fail('bad_request', FILES_TEXT.exists, 400);
  const replace = body.replace === true;
  const bucket = bucketOf(env, k.bucket);
  if (!bucket) return fail('unavailable', FILES_TEXT.unavailable, 503);

  await abortStale(env, now);
  const existing = await bucket.head(k.key);
  if (existing && !replace) return json({ ok: false, error: 'exists', message: FILES_TEXT.exists, existing: { size: existing.size, uploaded: new Date(existing.uploaded).toISOString() } }, 409);

  const mpu = await bucket.createMultipartUpload(k.key, { httpMetadata: { contentType: k.contentType } });
  await env.DB.prepare(
    'INSERT INTO admin_uploads (upload_id, bucket, object_key, content_type, replace, email, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).bind(mpu.uploadId, k.bucket, k.key, k.contentType, replace ? 1 : 0, email, now.toISOString()).run();
  await audit(env.DB, email, 'upload-start', `${auditKey(k.bucket, k.key)}${replace ? ' (replace)' : ''}`, now);
  return json({
    ok: true, uploadId: mpu.uploadId, bucket: k.bucket, key: k.key, contentType: k.contentType, replacing: !!existing,
    partSize: RECOMMENDED_PART_BYTES, ...uploadLimits(),
  });
}

/** POST /api/manage/files/upload/part?uploadId=...&partNumber=N, body: the part's raw bytes (application/octet-stream). */
export async function handleUploadPart(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const now = deps.now?.() ?? new Date();
  const url = new URL(request.url);
  const partNumber = Number(url.searchParams.get('partNumber'));
  if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS) return fail('bad_request', FILES_TEXT.partSize, 400);
  const lengthHeader = request.headers.get('content-length');
  if (lengthHeader === null || !/^\d{1,10}$/.test(lengthHeader.trim())) return fail('length_required', FILES_TEXT.lengthRequired, 411);
  const declared = Number(lengthHeader);
  if (declared < 1) return fail('part_size', FILES_TEXT.partSize, 400);
  if (declared > MAX_PART_BYTES) return fail('too_large', FILES_TEXT.partSize, 413);

  const up = await openUpload(env, url.searchParams.get('uploadId'), email, now);
  if (up instanceof Response) return up;
  const others = await env.DB.prepare('SELECT COALESCE(SUM(size), 0) AS n FROM admin_upload_parts WHERE upload_id = ? AND part_number != ?')
    .bind(up.upload_id, partNumber).first<{ n: number }>();
  if ((others?.n ?? 0) + declared > MAX_FILE_BYTES) return fail('too_large', FILES_TEXT.tooLarge, 413);

  const bytes = new Uint8Array(await request.arrayBuffer());
  if (bytes.byteLength !== declared) return fail('bad_request', FILES_TEXT.lengthRequired, 400);
  if (up.bucket === 'samples' && partNumber === 1 && !looksLikeAudio(extensionOf(up.object_key), bytes)) {
    return fail('bad_type', FILES_TEXT.notAudio, 415);
  }
  const bucket = bucketOf(env, up.bucket);
  if (!bucket) return fail('unavailable', FILES_TEXT.unavailable, 503);
  const part = await bucket.resumeMultipartUpload(up.object_key, up.upload_id).uploadPart(partNumber, bytes);
  await env.DB.prepare(
    `INSERT INTO admin_upload_parts (upload_id, part_number, size, etag) VALUES (?, ?, ?, ?)
     ON CONFLICT(upload_id, part_number) DO UPDATE SET size = excluded.size, etag = excluded.etag`,
  ).bind(up.upload_id, partNumber, bytes.byteLength, part.etag).run();
  return json({ ok: true, partNumber, etag: part.etag, size: bytes.byteLength });
}

/** Null when the stored parts form a valid R2 upload (1..n, equal sizes except a smaller-or-equal last part, 5 MiB minimum except the last). */
export function partLayoutProblem(parts: PartRow[]): string | null {
  if (!parts.length) return FILES_TEXT.partsMismatch;
  const sorted = [...parts].sort((a, b) => a.part_number - b.part_number);
  if (sorted.some((p, i) => p.part_number !== i + 1)) return FILES_TEXT.partsMismatch;
  const total = sorted.reduce((n, p) => n + p.size, 0);
  if (total > MAX_FILE_BYTES) return FILES_TEXT.tooLarge;
  if (sorted.length === 1) return null;
  const first = sorted[0].size;
  const last = sorted[sorted.length - 1].size;
  if (first < MIN_PART_BYTES || sorted.slice(0, -1).some((p) => p.size !== first) || last > first) return FILES_TEXT.partSize;
  return null;
}

/** POST /api/manage/files/upload/complete {uploadId, parts: [{partNumber, etag}]} */
export async function handleUploadComplete(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const body = await readJson(request, 64 * 1024);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', FILES_TEXT.partsMismatch, 413);
  const now = deps.now?.() ?? new Date();
  const up = await openUpload(env, body.uploadId, email, now);
  if (up instanceof Response) return up;

  const stored = (await env.DB.prepare('SELECT part_number, size, etag FROM admin_upload_parts WHERE upload_id = ? ORDER BY part_number')
    .bind(up.upload_id).all<PartRow>()).results;
  const given = Array.isArray(body.parts) ? body.parts as unknown[] : null;
  const matches = given !== null && given.length === stored.length && given.every((g, i) => {
    const o = g as Record<string, unknown> | null;
    return !!o && o.partNumber === stored[i].part_number && o.etag === stored[i].etag;
  });
  if (!matches) return fail('parts_mismatch', FILES_TEXT.partsMismatch, 400);
  const layout = partLayoutProblem(stored);
  if (layout) {
    const code = layout === FILES_TEXT.tooLarge ? 'too_large' : layout === FILES_TEXT.partsMismatch ? 'parts_mismatch' : 'part_size';
    return fail(code, layout, code === 'too_large' ? 413 : 400);
  }

  const bucket = bucketOf(env, up.bucket);
  if (!bucket) return fail('unavailable', FILES_TEXT.unavailable, 503);
  const mpu = bucket.resumeMultipartUpload(up.object_key, up.upload_id);
  const existing = await bucket.head(up.object_key);
  let trashKey: string | null = null;
  if (existing && !up.replace) {
    // Someone else created the file since start: never overwrite without the flag.
    try { await mpu.abort(); } catch { /* already gone */ }
    await env.DB.prepare('UPDATE admin_uploads SET aborted_at = ? WHERE upload_id = ?').bind(now.toISOString(), up.upload_id).run();
    return fail('exists', FILES_TEXT.exists, 409);
  }
  if (existing) {
    // Replace: keep the old version in the trash first (nothing is erased). On failure the upload stays open.
    const copy = await copyToTrash(bucket, up.object_key, existing, now);
    if (!copy.ok) return fail(copy.error, copy.message, copy.status);
    trashKey = copy.trashKey;
  }
  const parts: R2UploadedPart[] = stored.map((p) => ({ partNumber: p.part_number, etag: p.etag }));
  const obj = await mpu.complete(parts);
  await env.DB.prepare('UPDATE admin_uploads SET completed_at = ? WHERE upload_id = ?').bind(now.toISOString(), up.upload_id).run();
  invalidate(env, up.bucket, up.object_key);
  const size = stored.reduce((n, p) => n + p.size, 0);
  await audit(env.DB, email, existing ? 'replace' : 'upload',
    `${auditKey(up.bucket, up.object_key)} (${size} bytes)${trashKey ? `; old version at ${trashKey}` : ''}`, now);
  const name = up.object_key.slice(up.object_key.lastIndexOf('/') + 1);
  return json({
    ok: true, message: existing ? FILES_TEXT.replaced : FILES_TEXT.uploaded, replaced: !!existing, trashKey,
    file: { bucket: up.bucket, key: up.object_key, name, size, uploaded: new Date(obj?.uploaded ?? now).toISOString(), ...(up.bucket === 'samples' ? { url: samplePublicUrl(up.object_key) } : {}) },
  });
}

/** POST /api/manage/files/upload/abort {uploadId} */
export async function handleUploadAbort(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', FILES_TEXT.uploadUnknown, 413);
  const now = deps.now?.() ?? new Date();
  // Unlike part and complete, an upload past its age limit can still be aborted.
  if (typeof body.uploadId !== 'string' || !UPLOAD_ID_RE.test(body.uploadId)) return fail('bad_request', FILES_TEXT.uploadUnknown, 400);
  const row = await env.DB.prepare('SELECT * FROM admin_uploads WHERE upload_id = ?').bind(body.uploadId).first<UploadRow>();
  if (!row || row.email !== email || row.completed_at || row.aborted_at) return fail('upload_unknown', FILES_TEXT.uploadUnknown, 404);
  try { await bucketOf(env, row.bucket)?.resumeMultipartUpload(row.object_key, row.upload_id).abort(); } catch { /* already gone */ }
  await env.DB.prepare('UPDATE admin_uploads SET aborted_at = ? WHERE upload_id = ? AND completed_at IS NULL').bind(now.toISOString(), row.upload_id).run();
  await audit(env.DB, email, 'upload-abort', auditKey(row.bucket, row.object_key), now);
  return json({ ok: true, message: FILES_TEXT.aborted });
}

// ---------------------------------------------------------------- delete and download

/** POST /api/manage/files/delete {bucket, key} */
export async function handleDeleteFile(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', FILES_TEXT.badKey, 413);
  const catalogue = deps.catalogue ?? getCatalogue();
  const now = deps.now?.() ?? new Date();
  const k = checkExistingKey(body.bucket, body.key, catalogue);
  if (!k.ok) return fail(k.error, k.message, k.status);
  const bucket = bucketOf(env, k.bucket);
  if (!bucket) return fail('unavailable', FILES_TEXT.unavailable, 503);
  const moved = await moveToTrash(bucket, k.key, now);
  if (!moved.ok) return fail(moved.error, moved.message, moved.status);
  invalidate(env, k.bucket, k.key);
  await audit(env.DB, email, 'delete', `${auditKey(k.bucket, k.key)} -> ${moved.trashKey}`, now);
  return json({ ok: true, message: FILES_TEXT.deleted, trashKey: moved.trashKey });
}

/** GET /api/manage/files/download?bucket=deliverables&key=... streams the file as an attachment. */
export async function handleDownloadFile(request: Request, env: FilesEnv, email: string, deps: FilesDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  const catalogue = deps.catalogue ?? getCatalogue();
  const bucketName = url.searchParams.get('bucket');
  if (bucketName !== 'deliverables') return fail('bad_bucket', FILES_TEXT.badBucket, 400);
  const k = checkExistingKey(bucketName, url.searchParams.get('key'), catalogue);
  if (!k.ok) return fail(k.error, k.message, k.status);
  const bucket = env.DELIVERABLES;
  if (!bucket) return fail('unavailable', FILES_TEXT.unavailable, 503);
  const obj = await bucket.get(k.key);
  if (!obj || !hasBody(obj)) return fail('missing', FILES_TEXT.missing, 404);
  await audit(env.DB, email, 'download', auditKey('deliverables', k.key), deps.now?.() ?? new Date());
  return new Response(obj.body, {
    status: 200,
    headers: {
      'content-type': obj.httpMetadata?.contentType || k.contentType,
      'content-length': String(obj.size),
      'content-disposition': contentDisposition(k.key),
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy': "default-src 'none'; sandbox",
      'x-robots-tag': 'noindex',
      'referrer-policy': 'no-referrer',
    },
  });
}

