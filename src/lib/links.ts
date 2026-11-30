// Signed, expiring download links (C-04). Stateless: a token carries the order
// id, the R2 object key and an expiry, signed with HMAC-SHA256 under the Worker
// secret DOWNLOAD_SIGNING_KEY. Web Crypto only.
//
// Token (v1):  <payload>.<signature>, both base64url without padding.
//   payload bytes:  [0]      version (0x01)
//                   [1..4]   expiry, unix seconds, uint32 big-endian
//                   [5]      order id length n (1..255), then n bytes UTF-8
//                   [..+2]   object key length m (1..1024, uint16 BE), then m bytes UTF-8
//   signature:      HMAC-SHA256(key, "epmusic-dl." + <payload as base64url text>), 32 bytes
//
// The /dl/ route (download-handler.ts) also checks the order's status in D1 and
// that the key belongs to the order, so a refund revokes every link at once.
import type { Catalogue, CatalogueProduct } from './catalogue';
import type { OrderItem, OrderRow } from './db';
import type { R2Bucket, R2ListableBucket } from './r2';
import { MAX_KEY_BYTES, normaliseFileKey, PRODUCT_PREFIX } from './file-key.mjs';
import { listedProductKeys, listingCacheSeconds, ListingUnavailableError, usesListing, type ListingSource } from './product-files';

export const TOKEN_VERSION = 1;
export const MIN_SIGNING_KEY_BYTES = 32;
/** Link lifetime when DOWNLOAD_LINK_DAYS is unset. See DECISIONS.md [C-04]. */
export const DEFAULT_LINK_DAYS = 30;
export const MAX_LINK_DAYS = 366;
/** Longest token accepted before any decoding (a 1024-byte key is ~1.8 KB). */
export const MAX_TOKEN_LENGTH = 2048;
const MAX_ORDER_ID_BYTES = 255;
const SIG_BYTES = 32;
const SIGNING_CONTEXT = 'epmusic-dl.';

export { PRODUCT_PREFIX };
/** Prefix for per-order licence PDFs (stored by C-05): licences/<order id>/<licence number>.pdf. */
export const LICENCE_PREFIX = 'licences/';

/** Prefix for private report screenshots (C-13): reports/<report id>/<safe file name>. */
export const REPORT_PREFIX = 'reports/';
/** Report ids (also the token's "order id" for a screenshot link) start with this. */
export const REPORT_ID_PREFIX = 'rpt_';
/** Screenshot links in report issues and emails last this long (not DOWNLOAD_LINK_DAYS). */
export const REPORT_LINK_DAYS = 90;

/** Missing or unusable link configuration (signing key, lifetime, site URL). */
export class LinkConfigError extends Error {}

export interface LinkEnv {
  DOWNLOAD_SIGNING_KEY?: string;
  DOWNLOAD_LINK_DAYS?: string;
  SITE_URL?: string;
  DELIVERABLES?: R2Bucket;
  /** C-16: seconds (0 to 30) an isolate may reuse a product folder listing. Unset: 30. */
  PRODUCT_LISTING_CACHE_SECONDS?: string;
  [binding: string]: unknown;
}

export interface LinkClaims {
  version: number;
  orderId: string;
  key: string;
  /** Unix seconds. The link works while now < exp. */
  exp: number;
}

export type VerifyFailure = 'malformed' | 'bad_signature' | 'unsupported_version' | 'expired';
export type VerifyResult = { ok: true; claims: LinkClaims } | { ok: false; reason: VerifyFailure };

export interface DownloadLink {
  label: string;
  url: string;
}

const enc = new TextEncoder();
const strictDec = new TextDecoder('utf-8', { fatal: true });

// ---------------------------------------------------------------- base64url

export function b64urlEncode(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Strict decode: base64url alphabet, no padding, canonical. Null on anything else. */
export function b64urlDecode(s: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) return null;
  let bin: string;
  try {
    bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
  } catch {
    return null;
  }
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  // Reject non-canonical encodings (stray trailing bits), so one token has one spelling.
  return b64urlEncode(out) === s ? out : null;
}

// ---------------------------------------------------------------- key

let cachedKey: { secret: string; key: Promise<CryptoKey> } | null = null;

/** Throws LinkConfigError when the secret is unset or shorter than 32 bytes. */
function signingKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new LinkConfigError('DOWNLOAD_SIGNING_KEY is not set');
  const raw = enc.encode(secret);
  if (raw.length < MIN_SIGNING_KEY_BYTES) {
    throw new LinkConfigError(`DOWNLOAD_SIGNING_KEY must be at least ${MIN_SIGNING_KEY_BYTES} bytes`);
  }
  if (cachedKey?.secret !== secret) {
    cachedKey = {
      secret,
      key: crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']),
    };
  }
  return cachedKey.key;
}

async function mac(key: CryptoKey, payloadB64: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(SIGNING_CONTEXT + payloadB64)));
}

/** Constant-time comparison of two equal-length byte arrays (length is not secret here). */
export function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ---------------------------------------------------------------- tokens

function encodePayload(c: Omit<LinkClaims, 'version'>, version = TOKEN_VERSION): Uint8Array {
  const id = enc.encode(c.orderId);
  const key = enc.encode(c.key);
  if (id.length < 1 || id.length > MAX_ORDER_ID_BYTES) throw new Error('order id length out of range');
  if (key.length < 1 || key.length > MAX_KEY_BYTES) throw new Error('object key length out of range');
  if (!Number.isInteger(c.exp) || c.exp < 1 || c.exp > 0xffffffff) throw new Error('expiry out of range');
  const out = new Uint8Array(1 + 4 + 1 + id.length + 2 + key.length);
  const dv = new DataView(out.buffer);
  let o = 0;
  dv.setUint8(o, version); o += 1;
  dv.setUint32(o, c.exp); o += 4;
  dv.setUint8(o, id.length); o += 1;
  out.set(id, o); o += id.length;
  dv.setUint16(o, key.length); o += 2;
  out.set(key, o);
  return out;
}

function decodePayload(b: Uint8Array): LinkClaims | 'unsupported_version' | null {
  if (b.length < 1) return null;
  if (b[0] !== TOKEN_VERSION) return 'unsupported_version';
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let o = 1;
  if (b.length < o + 4 + 1) return null;
  const exp = dv.getUint32(o); o += 4;
  const n = dv.getUint8(o); o += 1;
  if (n < 1 || b.length < o + n + 2) return null;
  const idBytes = b.subarray(o, o + n); o += n;
  const m = dv.getUint16(o); o += 2;
  if (m < 1 || m > MAX_KEY_BYTES || b.length !== o + m) return null;
  const keyBytes = b.subarray(o, o + m);
  try {
    return { version: TOKEN_VERSION, exp, orderId: strictDec.decode(idBytes), key: strictDec.decode(keyBytes) };
  } catch {
    return null;
  }
}

/** Signs one link token. Throws LinkConfigError for a missing or short secret. */
export async function signToken(c: { orderId: string; key: string; exp: number }, secret: string | undefined): Promise<string> {
  const key = await signingKey(secret);
  const payload = b64urlEncode(encodePayload(c));
  return `${payload}.${b64urlEncode(await mac(key, payload))}`;
}

/**
 * Verifies a token: format, then signature (constant time), then version and
 * expiry. Throws LinkConfigError for a missing or short secret; every problem
 * with the token itself is a { ok: false } result.
 */
export async function verifyToken(token: string, secret: string | undefined, nowSeconds: number): Promise<VerifyResult> {
  const key = await signingKey(secret);
  const fail = (reason: VerifyFailure): VerifyResult => ({ ok: false, reason });
  if (typeof token !== 'string' || token.length > MAX_TOKEN_LENGTH) return fail('malformed');
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0]) return fail('malformed');
  const [payloadB64, sigB64] = parts;
  const payload = b64urlDecode(payloadB64);
  const sig = b64urlDecode(sigB64);
  if (!payload || !sig || sig.length !== SIG_BYTES) return fail('malformed');
  if (!timingSafeEqual(await mac(key, payloadB64), sig)) return fail('bad_signature');
  const claims = decodePayload(payload);
  if (claims === 'unsupported_version') return fail('unsupported_version');
  if (!claims) return fail('malformed');
  if (nowSeconds >= claims.exp) return fail('expired');
  return { ok: true, claims };
}

// ---------------------------------------------------------------- R2 keys

export { normaliseFileKey };

/** R2 keys for a product's catalogue files, in catalogue order, invalid entries dropped. */
export function productObjectKeys(product: CatalogueProduct): string[] {
  const out: string[] = [];
  for (const f of product.files ?? []) {
    const k = normaliseFileKey(product.sku, f);
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

/** One perusal mapping entry of a perusal product for a musical slug, or undefined. */
export function perusalEntry(product: CatalogueProduct, musical: string | null | undefined) {
  if (product.kind !== 'perusal' || !musical) return undefined;
  return (product.perusalScripts ?? []).find((e) => e.musical === musical);
}

/** R2 key of the perusal PDF for a musical slug (C-14), or null when the musical is not mapped or the entry is not a safe key. */
export function perusalObjectKey(product: CatalogueProduct, musical: string | null | undefined): string | null {
  const e = perusalEntry(product, musical);
  return e ? normaliseFileKey(product.sku, e.file) : null;
}

/** The listing source for an env: its DELIVERABLES binding and the cache lifetime (C-16). */
export function listingSourceOf(env: Pick<LinkEnv, 'DELIVERABLES' | 'PRODUCT_LISTING_CACHE_SECONDS'>): ListingSource {
  return { bucket: env.DELIVERABLES as R2ListableBucket | undefined, cacheSeconds: listingCacheSeconds(env) };
}

/**
 * What an order may download from one of its products. The one rule used by
 * download-links, the /dl/ allowlist (orderObjectKeys) and every resend:
 *   - a perusal order that recorded a musical: that musical's perusal PDF ONLY
 *     (C-14), never every mapped file and never the product's `files`;
 *   - a product with a non-empty `files` list: those files (explicit override);
 *   - a package or choreography with an empty list: the files in the bucket
 *     under products/<sku>/ right now (C-16, product-files.ts);
 *   - anything else (licence, an older perusal order): its `files`, usually none.
 * Throws LinkConfigError when a listing is needed and the bucket cannot be listed.
 */
export async function deliverableKeys(
  order: Pick<OrderRow, 'perusal_musical'>, product: CatalogueProduct, source: ListingSource = {},
): Promise<string[]> {
  if (product.kind === 'perusal' && order.perusal_musical) {
    const k = perusalObjectKey(product, order.perusal_musical);
    return k ? [k] : [];
  }
  if (!usesListing(product)) return productObjectKeys(product);
  try {
    return await listedProductKeys(product.sku, source);
  } catch (e) {
    if (e instanceof ListingUnavailableError) throw new LinkConfigError(e.message);
    throw e;
  }
}

/** Catalogue entries that do not map to a key (logged by callers; never served). */
export function invalidFileEntries(product: CatalogueProduct): unknown[] {
  return (product.files ?? []).filter((f) => normaliseFileKey(product.sku, f) === null);
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,128}$/;

/**
 * Hook for C-05: where an order's licence PDF lives in DELIVERABLES. C-05 must
 * store the PDF at exactly this key; the /dl/ route then allows it for the
 * order and signDownloadLinks links it. Null when the order has no licence.
 */
export function licencePdfKey(order: Pick<OrderRow, 'id' | 'licence_number'>): string | null {
  return licencePdfKeyFor(order.id, order.licence_number);
}

/** C-20: the key of any licence PDF of an order (a cart has one licence per package). Null for an unsafe id or number. */
export function licencePdfKeyFor(orderId: string, licenceNumber: string | null | undefined): string | null {
  const n = licenceNumber;
  if (!n || !SAFE_ID.test(orderId) || !SAFE_ID.test(n)) return null;
  return `${LICENCE_PREFIX}${orderId}/${n}.pdf`;
}

/**
 * Every key an order may download: the deliverable files of each product in its
 * stored items (deliverableKeys), plus its licence PDF. Read from the current
 * catalogue and bucket, so a file the editor removes (or the admin deletes from
 * a listing product) stops being served.
 */
export async function orderObjectKeys(
  order: OrderRow, catalogue: Catalogue, source: ListingSource = {}, licenceNumbers: readonly string[] = [],
): Promise<Set<string>> {
  const keys = new Set<string>();
  let items: OrderItem[] = [];
  try {
    const v = JSON.parse(order.items_json) as unknown;
    if (Array.isArray(v)) items = v as OrderItem[];
  } catch { /* no items: only the licence */ }
  for (const it of items) {
    const sku = it && typeof it.sku === 'string' ? it.sku : '';
    if (!sku || !Object.hasOwn(catalogue.products, sku)) continue;
    // C-20: a cart's perusal line carries its own musical; an older order's is on the order row.
    const musical = typeof it.musical === 'string' && it.musical ? it.musical : order.perusal_musical;
    for (const k of await deliverableKeys({ perusal_musical: musical }, catalogue.products[sku], source)) keys.add(k);
  }
  const lic = licencePdfKey(order);
  if (lic) keys.add(lic);
  // C-20: every other licence of the order (one per package), as listed in the licences table by the caller.
  for (const n of licenceNumbers) {
    const k = licencePdfKeyFor(order.id, n);
    if (k) keys.add(k);
  }
  return keys;
}

/** C-20: the licence numbers issued for an order (one per package), oldest first. */
export async function orderLicenceNumbers(db: { prepare(q: string): { bind(...v: unknown[]): { all<T>(): Promise<{ results: T[] }> } } }, orderId: string): Promise<string[]> {
  const r = await db.prepare('SELECT licence_number FROM licences WHERE order_id = ? ORDER BY issued_at, licence_number')
    .bind(orderId).all<{ licence_number: string }>();
  return r.results.map((x) => x.licence_number);
}

export const basename = (key: string) => key.slice(key.lastIndexOf('/') + 1);

// ---------------------------------------------------------------- links

/** DOWNLOAD_LINK_DAYS (whole days, 1..366); 30 when unset. Throws LinkConfigError if set but invalid. */
export function linkLifetimeDays(env: Pick<LinkEnv, 'DOWNLOAD_LINK_DAYS'>): number {
  const v = env.DOWNLOAD_LINK_DAYS;
  if (v === undefined || v === null || String(v).trim() === '') return DEFAULT_LINK_DAYS;
  const s = String(v).trim();
  const n = /^\d{1,3}$/.test(s) ? Number(s) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_LINK_DAYS) {
    throw new LinkConfigError(`DOWNLOAD_LINK_DAYS must be a whole number from 1 to ${MAX_LINK_DAYS}`);
  }
  return n;
}

/** Expiry (unix seconds) for links signed at `now`. */
export function linkExpiry(env: Pick<LinkEnv, 'DOWNLOAD_LINK_DAYS'>, now: Date): number {
  return Math.floor(now.getTime() / 1000) + linkLifetimeDays(env) * 86400;
}

/** SITE_URL without a trailing slash; https only (http for localhost). */
export function siteOrigin(env: Pick<LinkEnv, 'SITE_URL'>): string {
  const raw = typeof env.SITE_URL === 'string' ? env.SITE_URL.trim() : '';
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new LinkConfigError('SITE_URL is not set or not a URL');
  }
  const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) {
    throw new LinkConfigError('SITE_URL must be https');
  }
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

export interface SignLinksOptions {
  /**
   * Include the licence PDF (licencePdfKey). true: C-05 has stored it;
   * false: never; undefined (default): include it when DELIVERABLES has it.
   */
  licencePdf?: boolean;
  log?: (fields: Record<string, unknown>) => void;
  /** Listing source for listing products (C-16). Default: env.DELIVERABLES. */
  listing?: ListingSource;
}

/**
 * One link per deliverable file (deliverableKeys: the product's `files`, the
 * bucket listing for a package or choreography with no list (C-16), or for a
 * perusal order the one PDF of the chosen musical (C-14); label = file name),
 * then the licence PDF when stored. Throws LinkConfigError when the signing
 * key, lifetime or SITE_URL is unusable.
 */
export async function signDownloadLinks(
  order: OrderRow, product: CatalogueProduct, env: LinkEnv, now: Date = new Date(), opts: SignLinksOptions = {},
): Promise<DownloadLink[]> {
  // Fail on configuration before any work.
  await signingKey(env.DOWNLOAD_SIGNING_KEY);
  const origin = siteOrigin(env);
  const exp = linkExpiry(env, now);

  const bad = invalidFileEntries(product);
  if (bad.length) opts.log?.({ outcome: 'invalid_file_entries', sku: product.sku, count: bad.length });

  const keys = await deliverableKeys(order, product, opts.listing ?? listingSourceOf(env));
  if (product.kind === 'perusal' && order.perusal_musical && keys.length === 0) {
    // Paid for a musical whose perusal file has since been unmapped: fail (and retry) rather than deliver nothing.
    throw new LinkConfigError(`order ${order.id}: no perusal file is mapped for the chosen musical`);
  }
  if (keys.length === 0 && usesListing(product)) opts.log?.({ outcome: 'no_product_files', sku: product.sku });
  const lic = licencePdfKey(order);
  if (lic && opts.licencePdf !== false) {
    const stored = opts.licencePdf === true || (env.DELIVERABLES ? (await env.DELIVERABLES.head(lic)) !== null : false);
    if (stored) keys.push(lic);
  }

  const links: DownloadLink[] = [];
  for (const key of keys) {
    const token = await signToken({ orderId: order.id, key, exp }, env.DOWNLOAD_SIGNING_KEY);
    links.push({ label: basename(key), url: `${origin}/dl/${token}` });
  }
  return links;
}

// ---------------------------------------------------------------- report screenshots (C-13)

export const reportKey = (reportId: string, fileName: string) => `${REPORT_PREFIX}${reportId}/${fileName}`;

/** True when a verified token's claims name a report screenshot: id `rpt_...`, key `reports/<same id>/<name>`. */
export function isReportClaim(orderId: string, key: string): boolean {
  if (!orderId.startsWith(REPORT_ID_PREFIX) || orderId.includes('/')) return false;
  const prefix = `${REPORT_PREFIX}${orderId}/`;
  return key.startsWith(prefix) && key.length > prefix.length && !key.slice(prefix.length).includes('/');
}

/** Signed /dl/ link to one report screenshot, valid REPORT_LINK_DAYS days. Throws LinkConfigError on missing key or SITE_URL. */
export async function signReportLink(
  reportId: string, key: string, env: Pick<LinkEnv, 'DOWNLOAD_SIGNING_KEY' | 'SITE_URL'>, now: Date = new Date(),
): Promise<{ url: string; exp: number }> {
  await signingKey(env.DOWNLOAD_SIGNING_KEY);
  const origin = siteOrigin(env);
  const exp = Math.floor(now.getTime() / 1000) + REPORT_LINK_DAYS * 86400;
  return { url: `${origin}/dl/${await signToken({ orderId: reportId, key, exp }, env.DOWNLOAD_SIGNING_KEY)}`, exp };
}
