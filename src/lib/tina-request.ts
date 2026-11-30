/**
 * TinaCloud rewrites every image field to `https://assets.tina.io/<clientId>/<file>` (its own CDN,
 * with the media root stripped). The site serves images from its own `/uploads/` folder instead, so
 * the responsive-image pipeline (WebP variants, manifest sizes) keeps working. These helpers map
 * such URLs back to `/uploads/<file>`. Local mode already returns `/uploads/...`, so it is a no-op.
 */
import { requestWithMetadata as tinaRequest } from '@tinacms/astro/data';

// TinaCloud can also serve a file from a staging area: `assets.tina.io/<id>/__staging/<branch>/__file/<file>`. The
// `__staging/<branch>/__file/` part is not part of the file's path, so it is dropped too.
const TINA_ASSET = /^https:\/\/assets\.tina\.io\/[^/]+\/(?:__staging\/[^/]+\/__file\/)?(.+)$/;

export function localAsset(value: string): string {
  const m = TINA_ASSET.exec(value);
  return m ? `/uploads/${m[1]}` : value;
}

/** Deep copy with every TinaCloud asset URL mapped back to `/uploads/...`. */
export function localAssets<T>(value: T): T {
  if (typeof value === 'string') return localAsset(value) as T;
  if (Array.isArray(value)) return value.map(localAssets) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, localAssets(v)])) as T;
  }
  return value;
}

/**
 * Content fields that are PAID CONTENT and must never reach a page or the browser (C-19: a choreography product's
 * YouTube playlist, which is only ever emailed to the buyer by the Worker, from the catalogue).
 */
export const PRIVATE_FIELDS: readonly string[] = ['playlistUrl'];

/** Deep copy without the PRIVATE_FIELDS keys. */
export function withoutPrivateFields<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutPrivateFields) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(([k]) => !PRIVATE_FIELDS.includes(k)).map(([k, v]) => [k, withoutPrivateFields(v)]),
    ) as T;
  }
  return value;
}

/** What every page and island reads: asset URLs mapped back to local paths, private fields removed. */
export const publicData = <T>(data: T): T => withoutPrivateFields(localAssets(data));

/**
 * `requestWithMetadata` with the asset URLs mapped back to local paths and the private fields removed BEFORE Tina
 * records the form (the editor's preview payload) or the page sees them.
 */
export const requestWithMetadata = (async (...args: Parameters<typeof tinaRequest>) => {
  const [source, options] = args;
  const stripped = Promise.resolve(source).then((r) => (r ? { ...r, data: withoutPrivateFields(r.data) } : r));
  const result = await tinaRequest(stripped, options);
  return { ...result, data: localAssets(result.data) };
}) as typeof tinaRequest;
