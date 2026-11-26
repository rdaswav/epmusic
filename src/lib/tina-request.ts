/**
 * TinaCloud rewrites every image field to `https://assets.tina.io/<clientId>/<file>` (its own CDN,
 * with the media root stripped). The site serves images from its own `/uploads/` folder instead, so
 * the responsive-image pipeline (WebP variants, manifest sizes) keeps working. These helpers map
 * such URLs back to `/uploads/<file>`. Local mode already returns `/uploads/...`, so it is a no-op.
 */
import { requestWithMetadata as tinaRequest } from '@tinacms/astro/data';

const TINA_ASSET = /^https:\/\/assets\.tina\.io\/[^/]+\/(.+)$/;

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

/** `requestWithMetadata` with the asset URLs mapped back to local paths. */
export const requestWithMetadata = (async (...args: Parameters<typeof tinaRequest>) => {
  const result = await tinaRequest(...args);
  return { ...result, data: localAssets(result.data) };
}) as typeof tinaRequest;
