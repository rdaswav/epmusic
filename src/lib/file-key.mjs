// The one place a catalogue file entry becomes an R2 key. Plain JS so the catalogue build script
// (scripts/build-catalogue.mjs) and the Worker (src/lib/links.ts) validate entries identically.

/** Prefix for product files in the DELIVERABLES bucket: products/<sku>/<file>. */
export const PRODUCT_PREFIX = 'products/';
export const MAX_KEY_BYTES = 1024;

const SAFE_SEGMENT = /^[^\u0000-\u001f\u007f\\]+$/;
const enc = new TextEncoder();

/**
 * An entry is either a full key `products/<sku>/<path>` or a path relative to
 * `products/<sku>/` (e.g. "Script.pdf" or "tracks/01 Overture.mp3"); a leading
 * "/" is ignored. Anything that would leave the sku's folder (another sku's
 * prefix, "." or ".." segments, empty segments, backslashes, control
 * characters) gives null.
 * @param {string} sku
 * @param {unknown} entry
 * @returns {string | null}
 */
export function normaliseFileKey(sku, entry) {
  if (typeof entry !== 'string' || !sku || sku.includes('/')) return null;
  let s = entry.trim().replace(/^\/+/, '');
  if (!s) return null;
  const own = `${PRODUCT_PREFIX}${sku}/`;
  if (s.startsWith(PRODUCT_PREFIX)) {
    if (!s.startsWith(own)) return null;
  } else {
    s = own + s;
  }
  const rest = s.slice(own.length).split('/');
  if (!rest.length || rest.some((seg) => !seg || seg === '.' || seg === '..' || !SAFE_SEGMENT.test(seg))) return null;
  if (enc.encode(s).length > MAX_KEY_BYTES) return null;
  return s;
}
