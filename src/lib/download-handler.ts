// HTTP layer for GET/HEAD /dl/<token> (C-04): serves a private R2 object to the
// holder of a valid signed link. Separated from the route so tests can pass an
// env and a catalogue. Order of checks is load-bearing:
//   1. method                                   -> 405
//   2. signing key configured                   -> 500, nothing else touched
//   3. token format, signature, version, expiry -> 403 (no DB access)
//   4. order exists and is paid or fulfilled    -> missing/pending: the same 403;
//                                                  refunded/failed: 410
//   5. key belongs to the order                 -> the same 403
//      (its product's files, or for a product with no list the bucket listing now, C-16)
//      (a `rpt_` token for `reports/<id>/<file>` is checked against the reports table instead, C-13)
//   6. object exists in R2                      -> 404 (logged)
//   7. stream it (Range -> 206)
// A request can only learn anything about an order after presenting a token
// this Worker signed for that order.
import { getCatalogue, type Catalogue } from './catalogue';
import { getOrderById, type D1Database } from './db';
import { basename, isReportClaim, LinkConfigError, listingSourceOf, orderLicenceNumbers, orderObjectKeys, verifyToken, type LinkEnv } from './links';
import { hasBody, type R2Bucket, type R2Object } from './r2';

/**
 * New UI strings (not site copy), kept together so they can move to settings
 * later, like CHECKOUT_TEXT. See DECISIONS.md [C-04].
 */
export const DOWNLOAD_TEXT = {
  invalid: 'This download link is not valid or has expired. To get fresh links, reply to your order email.',
  gone: 'Downloads for this order are no longer available. If you think this is a mistake, reply to your order email.',
  missing: 'This file is not available right now. Please reply to your order email and we will send it to you.',
  unavailable: 'Downloads are not available right now. Please try again later.',
  changed: 'This file was just updated. Please try the link again.',
  range: 'Requested range not satisfiable.',
  method: 'Method not allowed',
} as const;

export interface DownloadEnv extends LinkEnv {
  DB: D1Database;
  DELIVERABLES?: R2Bucket;
}

export interface DownloadDeps {
  catalogue?: Catalogue;
  now?: () => Date;
}

/** Headers on every /dl/ response, success or error. */
const BASE_HEADERS: Record<string, string> = {
  'cache-control': 'private, no-store',
  'x-robots-tag': 'noindex',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
};

const text = (body: string, status: number, extra: Record<string, string> = {}) =>
  new Response(body, { status, headers: { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8', ...extra } });

/** One structured line per request. Ids and outcomes only: never the token, email or school. */
function logLine(fields: Record<string, unknown>) {
  console.log(JSON.stringify({ src: 'download', ...fields }));
}

const MIME: Record<string, string> = {
  pdf: 'application/pdf',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  flac: 'audio/flac',
  mp4: 'video/mp4',
  m4v: 'video/x-m4v',
  mov: 'video/quicktime',
  webm: 'video/webm',
  zip: 'application/zip',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  txt: 'text/plain; charset=utf-8',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
};

/** The type stored on the object at upload, else from the file extension, else octet-stream. */
export function contentTypeFor(key: string, obj?: Pick<R2Object, 'httpMetadata'>): string {
  const stored = obj?.httpMetadata?.contentType?.trim();
  if (stored && stored !== 'application/octet-stream') return stored;
  const ext = key.includes('.') ? key.slice(key.lastIndexOf('.') + 1).toLowerCase() : '';
  return Object.hasOwn(MIME, ext) ? MIME[ext] : 'application/octet-stream';
}

const rfc5987 = (s: string) =>
  encodeURIComponent(s).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** attachment; filename="<basename>" (ASCII-safe), plus filename* when the name is not plain ASCII. */
export function contentDisposition(key: string): string {
  const name = basename(key);
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return ascii === name
    ? `attachment; filename="${name}"`
    : `attachment; filename="${ascii}"; filename*=UTF-8''${rfc5987(name)}`;
}

export type ParsedRange = { offset: number; length: number } | 'unsatisfiable' | null;

/**
 * One "bytes=" range against an object of `size` bytes. Null means serve the
 * whole object (no header, a multi-range or a syntactically invalid header,
 * which RFC 9110 says to ignore).
 */
export function parseRange(header: string | null, size: number): ParsedRange {
  if (!header) return null;
  const m = /^\s*bytes\s*=\s*(\d{0,15})\s*-\s*(\d{0,15})\s*$/i.exec(header);
  if (!m) return null;
  const [, a, b] = m;
  if (!a && !b) return null;
  if (!a) {
    const n = Number(b);
    if (n === 0 || size === 0) return 'unsatisfiable';
    const offset = Math.max(0, size - n);
    return { offset, length: size - offset };
  }
  const start = Number(a);
  if (start >= size) return 'unsatisfiable';
  const end = b ? Math.min(Number(b), size - 1) : size - 1;
  if (end < start) return null;
  return { offset: start, length: end - start + 1 };
}

export async function handleDownload(
  request: Request, token: string, env: DownloadEnv, deps: DownloadDeps = {},
): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return text(DOWNLOAD_TEXT.method, 405, { allow: 'GET, HEAD' });
  const now = deps.now?.() ?? new Date();

  let verified: Awaited<ReturnType<typeof verifyToken>>;
  try {
    verified = await verifyToken(token, env.DOWNLOAD_SIGNING_KEY, Math.floor(now.getTime() / 1000));
  } catch (e) {
    if (!(e instanceof LinkConfigError)) throw e;
    logLine({ outcome: 'config_error', error: e.message });
    return text(DOWNLOAD_TEXT.unavailable, 500);
  }
  if (!verified.ok) {
    logLine({ outcome: 'invalid_token', reason: verified.reason });
    return text(DOWNLOAD_TEXT.invalid, 403);
  }
  const { orderId, key } = verified.claims;
  const bucket = env.DELIVERABLES;
  if (!bucket) {
    logLine({ outcome: 'config_error', error: 'DELIVERABLES binding missing' });
    return text(DOWNLOAD_TEXT.unavailable, 500);
  }

  if (isReportClaim(orderId, key)) {
    // A report screenshot (C-13): the report row must exist and name exactly this key. No order is involved.
    const row = await env.DB.prepare('SELECT screenshot_key FROM reports WHERE id = ?').bind(orderId).first<{ screenshot_key: string | null }>();
    if (!row || row.screenshot_key !== key) {
      logLine({ orderId, outcome: 'report_not_found' });
      return text(DOWNLOAD_TEXT.invalid, 403);
    }
  } else {
    const order = await getOrderById(env.DB, orderId);
    if (!order || (order.status !== 'paid' && order.status !== 'fulfilled')) {
      if (order && (order.status === 'refunded' || order.status === 'failed')) {
        logLine({ orderId, outcome: 'order_not_payable', status: order.status });
        return text(DOWNLOAD_TEXT.gone, 410);
      }
      // No order, or a pending one: indistinguishable from a bad token.
      logLine({ orderId, outcome: order ? 'order_pending' : 'order_not_found' });
      return text(DOWNLOAD_TEXT.invalid, 403);
    }

    const catalogue = deps.catalogue ?? getCatalogue();
    let allowed: Set<string>;
    try {
      // C-20: an order may hold one licence per package; their PDFs are allowed too.
      allowed = await orderObjectKeys(order, catalogue, listingSourceOf(env), await orderLicenceNumbers(env.DB, order.id));
    } catch (e) {
      if (!(e instanceof LinkConfigError)) throw e;
      logLine({ orderId, outcome: 'config_error', error: e.message });
      return text(DOWNLOAD_TEXT.unavailable, 500);
    }
    if (!allowed.has(key)) {
      logLine({ orderId, outcome: 'key_not_allowed', key });
      return text(DOWNLOAD_TEXT.invalid, 403);
    }
  }

  const head = await bucket.head(key);
  if (!head) {
    logLine({ orderId, outcome: 'object_missing', key });
    return text(DOWNLOAD_TEXT.missing, 404);
  }

  const size = head.size;
  const ifRange = request.headers.get('if-range');
  const range = ifRange && ifRange.trim() !== head.httpEtag ? null : parseRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    return text(DOWNLOAD_TEXT.range, 416, { 'content-range': `bytes */${size}`, 'accept-ranges': 'bytes' });
  }

  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    'content-type': contentTypeFor(key, head),
    'content-disposition': contentDisposition(key),
    'accept-ranges': 'bytes',
    etag: head.httpEtag,
    'last-modified': head.uploaded.toUTCString(),
    'content-length': String(range ? range.length : size),
  };
  if (range) headers['content-range'] = `bytes ${range.offset}-${range.offset + range.length - 1}/${size}`;
  const status = range ? 206 : 200;

  if (method === 'HEAD') {
    logLine({ orderId, outcome: 'head', key, status });
    return new Response(null, { status, headers });
  }

  // onlyIf: the bytes must come from the object the headers above describe.
  const obj = await bucket.get(key, {
    ...(range ? { range: { offset: range.offset, length: range.length } } : {}),
    onlyIf: { etagMatches: head.etag },
  });
  if (!obj) {
    logLine({ orderId, outcome: 'object_missing', key });
    return text(DOWNLOAD_TEXT.missing, 404);
  }
  if (!hasBody(obj)) {
    logLine({ orderId, outcome: 'object_changed', key });
    return text(DOWNLOAD_TEXT.changed, 503, { 'retry-after': '1' });
  }
  logLine({ orderId, outcome: 'served', key, status, bytes: range ? range.length : size });
  return new Response(obj.body, { status, headers });
}
