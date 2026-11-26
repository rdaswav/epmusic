// What <Picture> renders for an upload, as plain data so it can be unit-tested (src/components/Picture.astro only prints it).
import { hasDerivatives, imageSize, type ImageLookup } from './files';
import { buildSrcset, canonicalUpload, fallbackVariant, hasVariants } from './image-variants.mjs';

export interface PictureInput {
  src: string;
  alt?: string | null;
  /** `sizes` attribute: how wide the image is laid out at each breakpoint. */
  sizes: string;
  /** Above-the-fold image: loads eagerly with fetchpriority high. */
  priority?: boolean;
  /** Override loading (default lazy, or eager when priority). */
  loading?: 'lazy' | 'eager';
  /** data-tina-field value for click-to-edit (from tf()). */
  tinaField?: string;
  class?: string;
}

export function pictureModel(
  { src, alt, sizes, priority = false, loading = priority ? 'eager' : 'lazy', tinaField, class: className }: PictureInput,
  lookup: ImageLookup = { imageSize, hasDerivatives },
  // MODE, not DEV: the Cloudflare prerender reports DEV true during `astro build`. In `astro dev` the derivatives may not exist, so use the originals.
  mode: string = import.meta.env.MODE,
) {
  const size = lookup.imageSize(src);
  const plain = canonicalUpload(src); // variant names come from the file name on disk
  const derived = mode !== 'development' && size && hasVariants(plain) && lookup.hasDerivatives(src);
  const srcset = derived ? buildSrcset(plain, size.width) : '';
  const fallback = derived ? fallbackVariant(plain, size.width) : null;
  const img = {
    class: className,
    'data-tina-field': tinaField,
    alt: alt ?? '',
    width: size?.width,
    height: size?.height,
    loading,
    fetchpriority: priority ? ('high' as const) : undefined,
    decoding: 'async' as const,
  };
  return srcset && fallback
    ? { picture: true as const, srcset, sizes, img: { ...img, src: fallback.path } }
    : { picture: false as const, srcset: '', sizes, img: { ...img, src } };
}
