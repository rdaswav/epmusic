// Delivery from the bucket listing (C-16). A package or choreography product whose `files` list in
// content is empty delivers whatever is in DELIVERABLES under products/<sku>/ at the moment it is
// needed (fulfilment, /dl/, resend), so an upload is live for the next buyer with no content edit.
// A non-empty `files` list stays an explicit override (links.ts). Perusal and licence products never
// use the listing.
//
// Listing rules (one level: products/<sku>/<name>, nothing in sub-folders):
//   hidden and junk names are skipped: a leading "." or "_", .DS_Store, Thumbs.db, desktop.ini,
//   names ending "~"; sub-folders (trash/ included) are never listed.
//   order: names containing "script" first, then "sheet music", "rehearsal", "performance",
//   "backdrop", "artwork", then the rest; natural sort by name inside each group.
//
// Cache: per isolate, per bucket and sku, PRODUCT_LISTING_CACHE_SECONDS (0 to 30, default 30).
// Admin uploads and deletes clear the sku's entry in their isolate.
import type { CatalogueProduct } from './catalogue';
import { normaliseFileKey, PRODUCT_PREFIX } from './file-key.mjs';
import type { R2ListableBucket, R2Object } from './r2';

export const DEFAULT_LISTING_CACHE_SECONDS = 30;
export const MAX_LISTING_CACHE_SECONDS = 30;
/** Most objects read from one product folder (pages of 1000). Far more than any product holds. */
const MAX_LISTED = 5000;

const JUNK_NAMES = new Set(['.ds_store', 'thumbs.db', 'desktop.ini']);
/** Group order: the first entry a name contains (lower-cased) decides its group. */
export const FILE_ORDER = ['script', 'sheet music', 'rehearsal', 'performance', 'backdrop', 'artwork'] as const;

const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

/** True for names the listing never delivers or shows (hidden, junk, "_" prefixed, editor backups). */
export function isHiddenName(name: string): boolean {
  if (!name) return true;
  const lower = name.toLowerCase();
  return name.startsWith('.') || name.startsWith('_') || name.endsWith('~') || JUNK_NAMES.has(lower);
}

const groupOf = (name: string) => {
  const lower = name.toLowerCase();
  const i = FILE_ORDER.findIndex((w) => lower.includes(w));
  return i === -1 ? FILE_ORDER.length : i;
};

/** Delivery order: preference group, then natural order by name, then plain code-unit order (deterministic). */
export function compareFileNames(a: string, b: string): number {
  return groupOf(a) - groupOf(b) || collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/** True when a product delivers from the listing: package or choreography with an empty `files` list. */
export function usesListing(product: Pick<CatalogueProduct, 'kind' | 'files'>): boolean {
  return (product.kind === 'package' || product.kind === 'choreography') && !(product.files ?? []).length;
}

/** Products that take uploaded files at all (licence and perusal do not, perusal has its own mapping). */
export const takesFiles = (product: Pick<CatalogueProduct, 'kind'>) => product.kind === 'package' || product.kind === 'choreography';

export interface ListedFile { key: string; name: string; size: number; uploaded: string }

/**
 * Visible objects directly under `prefix` (which must end in "/"), sorted for delivery. Sub-folders
 * (including trash/) are skipped by the delimiter. Each key must also pass `accept` (used for the
 * normaliseFileKey safety check on product folders).
 */
export async function listFolder(
  bucket: R2ListableBucket, prefix: string, accept: (key: string, name: string) => boolean = () => true,
): Promise<ListedFile[]> {
  const out: ListedFile[] = [];
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix, delimiter: '/', cursor, limit: 1000 });
    for (const o of page.objects as R2Object[]) {
      const name = o.key.slice(prefix.length);
      if (!name || name.includes('/') || isHiddenName(name) || !accept(o.key, name)) continue;
      out.push({ key: o.key, name, size: o.size, uploaded: new Date(o.uploaded).toISOString() });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor && out.length < MAX_LISTED);
  return out.sort((a, b) => compareFileNames(a.name, b.name));
}

/** Visible files of one product folder: products/<sku>/<name>, each a key normaliseFileKey accepts. */
export function listProductFiles(bucket: R2ListableBucket, sku: string): Promise<ListedFile[]> {
  return listFolder(bucket, `${PRODUCT_PREFIX}${sku}/`, (key, name) => normaliseFileKey(sku, name) === key);
}

// ---------------------------------------------------------------- cache

const cache = new WeakMap<object, Map<string, { at: number; keys: string[] }>>();

/** PRODUCT_LISTING_CACHE_SECONDS as whole seconds in 0..30; anything unset or unusable gives 30. */
export function listingCacheSeconds(env: { PRODUCT_LISTING_CACHE_SECONDS?: unknown } | undefined): number {
  const raw = env?.PRODUCT_LISTING_CACHE_SECONDS;
  const s = typeof raw === 'string' ? raw.trim() : typeof raw === 'number' ? String(raw) : '';
  if (!/^\d{1,2}$/.test(s)) return DEFAULT_LISTING_CACHE_SECONDS;
  return Math.min(Number(s), MAX_LISTING_CACHE_SECONDS);
}

/** Where a listing comes from: the DELIVERABLES binding and how long this isolate may reuse it. */
export interface ListingSource { bucket?: R2ListableBucket; cacheSeconds?: number; now?: () => number }

/** Forgets cached listings: one sku (after an admin upload or delete) or everything. */
export function clearListingCache(bucket?: object, sku?: string): void {
  if (!bucket) return;
  const m = cache.get(bucket);
  if (!m) return;
  if (sku === undefined) m.clear();
  else m.delete(sku);
}

/** Delivery keys of a listing product, sorted. Throws when the bucket is not bound (a paid order must not go out empty-handed silently). */
export async function listedProductKeys(sku: string, source: ListingSource): Promise<string[]> {
  const { bucket } = source;
  if (!bucket || typeof bucket.list !== 'function') throw new ListingUnavailableError('DELIVERABLES binding missing or cannot list');
  const ttl = Math.min(Math.max(source.cacheSeconds ?? DEFAULT_LISTING_CACHE_SECONDS, 0), MAX_LISTING_CACHE_SECONDS) * 1000;
  const now = source.now?.() ?? Date.now();
  let m = cache.get(bucket);
  const hit = m?.get(sku);
  if (ttl > 0 && hit && now - hit.at < ttl) return [...hit.keys];
  const keys = (await listProductFiles(bucket, sku)).map((f) => f.key);
  if (ttl > 0) {
    if (!m) { m = new Map(); cache.set(bucket, m); }
    m.set(sku, { at: now, keys });
  }
  return [...keys];
}

/** The bucket cannot be listed (binding missing). */
export class ListingUnavailableError extends Error {}
