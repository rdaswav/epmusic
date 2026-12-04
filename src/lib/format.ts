// Small, pure display helpers (no content, no copy).
import type { Musical, Product } from './data';

/** Numbers become "$250 AUD" (no decimals when whole, else "$25.50 AUD"). Strings pass through as stored. */
export function formatPrice(price: number | string | null | undefined): string {
  if (price === null || price === undefined || price === '') return '';
  if (typeof price === 'string') return price;
  if (!Number.isFinite(price)) return '';
  return '$' + (Number.isInteger(price) ? String(price) : price.toFixed(2)) + ' AUD';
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

/** "16 July 2024" (en-AU, UTC so the stored date never shifts). Empty for missing or invalid dates. */
export function formatDate(date: string | Date | null | undefined): string {
  if (!date) return '';
  const d = new Date(date);
  if (Number.isNaN(d.valueOf())) return '';
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/** 1536 -> "1.5 KB", 2_400_000 -> "2.3 MB". Empty when unknown. */
export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

/** YouTube URLs for a video id: poster image, privacy-enhanced embed, watch page. Null for a missing or unsafe id. */
export function youtubeUrls(id: string | null | undefined) {
  if (!id || !/^[A-Za-z0-9_-]{6,20}$/.test(id)) return null;
  return {
    poster: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    embed: `https://www.youtube-nocookie.com/embed/${id}?autoplay=1`,
    watch: `https://www.youtube.com/watch?v=${id}`,
  };
}

/**
 * Splits a title into its text and a single trailing full stop, so the stop can be styled
 * (the page title band shows it in the accent colour). head + dot is always byte-identical to the input.
 */
export function splitTrailingPeriod(text: string | null | undefined): { head: string; dot: string } {
  const s = text ?? '';
  return s.endsWith('.') && !s.endsWith('..') ? { head: s.slice(0, -1), dot: '.' } : { head: s, dot: '' };
}
