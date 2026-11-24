// Small, pure display helpers (no content, no copy).
import type { Musical, Product } from './data';

/** Numbers become "$250" (no decimals when whole, else "$25.50"). Strings pass through as stored. */
export function formatPrice(price: number | string | null | undefined): string {
  if (price === null || price === undefined || price === '') return '';
  if (typeof price === 'string') return price;
  if (!Number.isFinite(price)) return '';
  return '$' + (Number.isInteger(price) ? String(price) : price.toFixed(2));
}

/**
 * The price shown for a musical: the package product's price when it has one (the single
 * source of prices), otherwise the verbatim `facts.cost` line.
 */
export function musicalPrice(m: Pick<Musical, 'package' | 'facts'>): string {
  const pkg = m.package as Pick<Product, 'price'> | null | undefined;
  const fromProduct = pkg && typeof pkg.price === 'number' ? formatPrice(pkg.price) : '';
  return fromProduct || m.facts?.cost || '';
}
