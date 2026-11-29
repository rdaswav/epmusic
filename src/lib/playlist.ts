// Which purchases carry a choreography playlist (C-19). Kept apart from catalogue.ts so code that only needs this
// rule does not load the generated catalogue.
import type { CatalogueProduct } from './catalogue';

/**
 * The playlist to send for a purchase of `product`: only a choreography product has one; a package, perusal or
 * licence purchase gets nothing, even if the field were set by mistake (the catalogue build refuses that too).
 * PAID CONTENT: the result goes in emails only, never on a page.
 */
export function playlistFor(product: Pick<CatalogueProduct, 'kind' | 'playlistUrl'> | null | undefined): string | null {
  return product?.kind === 'choreography' && product.playlistUrl ? product.playlistUrl : null;
}
