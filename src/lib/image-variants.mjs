// Pure helpers shared by scripts/build-images.mjs (writes the files), Picture.astro (links them)
// and the unit tests. Both sides derive the variant list from the same original width, so a
// page can never point at a file the script did not write.

/** Widths we generate, never upscaled. The original width is added when it is smaller than the largest. */
export const STANDARD_WIDTHS = [400, 640, 800, 1200, 1600];
/** Largest variant used for the plain `<img src>` fallback. */
export const FALLBACK_WIDTH = 1200;
export const VARIANT_DIR = '/uploads/_img';
const RASTER = /\.(jpe?g|png|webp|gif)$/i;

/** True when a content path is an upload we make derivatives for. */
export const hasVariants = (src) => typeof src === 'string' && src.startsWith('/uploads/') && !src.startsWith(`${VARIANT_DIR}/`) && RASTER.test(src);

/** Variant widths for an image of the given intrinsic width: standard widths below it, plus its own width up to 1600. */
export function variantWidths(originalWidth) {
  if (!Number.isFinite(originalWidth) || originalWidth <= 0) return [];
  const widths = STANDARD_WIDTHS.filter((w) => w < originalWidth);
  if (originalWidth <= STANDARD_WIDTHS[STANDARD_WIDTHS.length - 1]) widths.push(Math.round(originalWidth));
  return widths;
}

/**
 * The on-disk form of an upload path. Tina URLs may be percent-encoded (`My%20Photo.jpg`); the file is
 * `My Photo.jpg`. Returns the input when it is not valid percent-encoding.
 */
export function canonicalUpload(src) {
  if (typeof src !== 'string') return src;
  try {
    return decodeURI(src);
  } catch {
    return src;
  }
}

/**
 * `/uploads/foo~mv2.png` + 800 -> `/uploads/_img/foo~mv2-800.webp`.
 * Characters outside `A-Za-z0-9._~-` become `_`, so an editor upload named `My Photo (1).jpg` still
 * gives a path that is safe in a `srcset` (no spaces or commas). Existing names are unchanged.
 */
export function variantPath(src, width) {
  const stem = src.slice(src.lastIndexOf('/') + 1).replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9._~-]/g, '_');
  return `${VARIANT_DIR}/${stem}-${width}.webp`;
}

/** `srcset` value for the WebP variants, or '' when there are none. */
export const buildSrcset = (src, originalWidth) =>
  variantWidths(originalWidth).map((w) => `${variantPath(src, w)} ${w}w`).join(', ');

/** The variant used as the plain `<img src>`: the largest one at or under FALLBACK_WIDTH (or the smallest there is). */
export function fallbackVariant(src, originalWidth) {
  const widths = variantWidths(originalWidth);
  if (!widths.length) return null;
  const w = [...widths].reverse().find((x) => x <= FALLBACK_WIDTH) ?? widths[0];
  return { path: variantPath(src, w), width: w };
}
