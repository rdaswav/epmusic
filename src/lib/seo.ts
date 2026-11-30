// Titles, meta descriptions and JSON-LD (deliverables/B-seo-checklist.md). Pure functions: every string
// is passed in from content. Nothing here writes new copy; text is only trimmed to fit (whole sentences
// first, then a word boundary with an ellipsis).
import { formatPrice } from './format';

export const BRAND = 'EPmusic';
export const TITLE_MAX = 60;
export const DESCRIPTION_MAX = 160;
const ELLIPSIS = '…';
const SCHEMA_ORG = 'https://schema.org';

export type JsonLd = Record<string, unknown>;

const collapse = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Removes the markdown the content uses (links, headings, list markers, emphasis). */
export function stripMarkdown(s: string): string {
  return collapse(
    s
      .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/^\s{0,3}(#{1,6}|[-*+]|\d+\.)\s+/gm, '')
      .replace(/[*`]+/g, ''),
  );
}

/** Text of one node of a Tina rich-text body (an AST node with `text` or `children`). */
const inlineText = (n: any): string =>
  typeof n?.text === 'string' ? n.text : Array.isArray(n?.children) ? n.children.map(inlineText).join('') : '';

/** The first non-empty block of a body: a Tina rich-text AST or a raw markdown string. */
export function firstBlock(body: unknown): string {
  if (typeof body === 'string') {
    const first = body.split(/\n\s*\n/).map((p) => stripMarkdown(p)).find(Boolean);
    return first ?? '';
  }
  const root = body as { children?: unknown[] } | null | undefined;
  for (const child of root?.children ?? []) {
    const text = collapse(inlineText(child));
    if (text) return text;
  }
  return '';
}

/** All the body's text, for a description taken from the first sentence. */
export function bodyText(body: unknown): string {
  if (typeof body === 'string') return stripMarkdown(body);
  const root = body as { children?: unknown[] } | null | undefined;
  return collapse((root?.children ?? []).map(inlineText).join(' '));
}

/** The first sentence of `text` (or all of it when it has no sentence end). */
export function firstSentence(text: string): string {
  const t = collapse(text);
  const m = t.match(/^.*?[.!?](?=\s|$)/);
  return m ? m[0] : t;
}

/** Shortens `text` to at most `max` characters at a word boundary, with an ellipsis when cut. */
export function clip(text: string, max: number): string {
  const t = collapse(text);
  if (t.length <= max) return t;
  const cut = t.slice(0, max - ELLIPSIS.length);
  const at = cut.lastIndexOf(' ');
  return `${(at > 0 ? cut.slice(0, at) : cut).replace(/[\s,;:–-]+$/, '')}${ELLIPSIS}`;
}

/**
 * A meta description from existing copy: the longest run of whole sentences that fits in `max`
 * characters. A single sentence longer than `max` is clipped at a word boundary.
 */
export function metaDescription(text: string, max = DESCRIPTION_MAX): string {
  const clean = collapse(text);
  if (clean.length <= max) return clean;
  const sentences = clean.match(/[^.!?]+[.!?]+(?=\s|$)/g) ?? [];
  let out = '';
  for (const s of sentences) {
    const next = `${out} ${s}`.trim();
    if (next.length > max) break;
    out = next;
  }
  return out || clip(clean, max);
}

/**
 * `name | brand`, unless the name already carries the brand. Over TITLE_MAX the name is clipped (the brand
 * stays whole, since it identifies the page in results).
 */
export function pageTitle(name: string, brand = BRAND): string {
  const n = collapse(name);
  const suffix = n.toLowerCase().includes(brand.toLowerCase()) ? '' : ` | ${brand}`;
  if (`${n}${suffix}`.length <= TITLE_MAX) return `${n}${suffix}`;
  return clip(n, TITLE_MAX - suffix.length) + suffix;
}

export interface PageMeta {
  title: string;
  description?: string;
  image?: string;
  imageAlt?: string;
}

/**
 * Title and description for a page. The content's `seo.title` / `seo.description` win when set;
 * otherwise the page's own name and the given fallback description (existing copy) are used.
 */
export function pageMeta(o: {
  seo?: { title?: string | null; description?: string | null } | null;
  name?: string | null;
  brand?: string;
  description?: string | null;
  image?: string | null;
  imageAlt?: string | null;
}): PageMeta {
  const brand = o.brand ?? BRAND;
  const desc = o.seo?.description || o.description;
  return {
    title: pageTitle(o.seo?.title || o.name || brand, brand),
    description: desc ? metaDescription(desc) : undefined,
    image: o.image || undefined,
    imageAlt: o.imageAlt || undefined,
  };
}

/**
 * Meta description for a product: the first sentence of its own description, then its price. A list-style
 * first line ("This package contains:") has no sentence to use, so `fallback` (existing copy about the
 * owning musical, its tagline) stands in, and the product name when there is none.
 */
export function productDescription(o: {
  name: string; body: unknown; price: number | string | null | undefined; fallback?: string | null;
}): string {
  const lead = firstBlock(o.body);
  const sentence = lead && !lead.endsWith(':')
    ? firstSentence(lead)
    : o.fallback ? firstSentence(o.fallback) : o.name;
  const price = formatPrice(o.price);
  const suffix = price ? ` Price: ${price} AUD.` : '';
  return clip(sentence, DESCRIPTION_MAX - suffix.length) + suffix;
}

/** A page path with the trailing slash the build uses (`build.format` is `directory`). */
export function canonicalPath(pathname: string): string {
  if (pathname.endsWith('/') || /\.[a-z0-9]+$/i.test(pathname)) return pathname;
  return `${pathname}/`;
}

export function absoluteUrl(path: string, site: string | URL): string {
  return new URL(path, site).href;
}

/** Serialises JSON-LD for a <script> body: `<` is escaped so no value can close the tag. */
export function jsonLdHtml(obj: JsonLd): string {
  return JSON.stringify(obj).replace(/</g, '\\u003c');
}

export function organizationJsonLd(o: {
  name: string;
  url: string;
  telephone?: string | null;
  email?: string | null;
  /** Year the business was founded (four digits); anything else is left out. */
  foundingYear?: string | null;
  sameAs?: Array<string | null | undefined>;
}): JsonLd {
  const sameAs = (o.sameAs ?? []).filter((s): s is string => !!s);
  return {
    '@context': SCHEMA_ORG,
    '@type': 'Organization',
    name: o.name,
    url: o.url,
    ...(o.telephone ? { telephone: o.telephone } : {}),
    ...(o.email ? { email: o.email } : {}),
    ...(o.foundingYear && /^\d{4}$/.test(o.foundingYear.trim()) ? { foundingDate: o.foundingYear.trim() } : {}),
    areaServed: 'AU',
    ...(sameAs.length ? { sameAs } : {}),
  };
}

export function productJsonLd(o: {
  name: string;
  description?: string;
  image?: string;
  url: string;
  sku?: string;
  price: number;
  available: boolean;
  offerUrl: string;
}): JsonLd {
  return {
    '@context': SCHEMA_ORG,
    '@type': 'Product',
    name: o.name,
    ...(o.description ? { description: o.description } : {}),
    ...(o.image ? { image: o.image } : {}),
    ...(o.sku ? { sku: o.sku } : {}),
    brand: { '@type': 'Brand', name: BRAND },
    url: o.url,
    offers: {
      '@type': 'Offer',
      url: o.offerUrl,
      price: o.price,
      priceCurrency: 'AUD',
      availability: o.available ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
    },
  };
}

export function breadcrumbJsonLd(items: ReadonlyArray<{ name: string; url: string }>): JsonLd {
  return {
    '@context': SCHEMA_ORG,
    '@type': 'BreadcrumbList',
    itemListElement: items.map((it, i) => ({ '@type': 'ListItem', position: i + 1, name: it.name, item: it.url })),
  };
}

export function blogPostingJsonLd(o: {
  headline: string;
  url: string;
  image?: string;
  datePublished?: string;
  dateModified?: string;
  author: string;
  publisher: string;
}): JsonLd {
  return {
    '@context': SCHEMA_ORG,
    '@type': 'BlogPosting',
    headline: o.headline,
    url: o.url,
    mainEntityOfPage: o.url,
    ...(o.image ? { image: o.image } : {}),
    ...(o.datePublished ? { datePublished: o.datePublished } : {}),
    ...(o.dateModified || o.datePublished ? { dateModified: o.dateModified ?? o.datePublished } : {}),
    author: { '@type': 'Organization', name: o.author },
    publisher: { '@type': 'Organization', name: o.publisher },
  };
}

/**
 * The Product for a product document (price from the document), or null when it has no numeric price.
 * `description` is the page's meta description, so the structured data and the meta tag agree.
 */
export function productSchema(
  site: string,
  p: { filename: string; name: string; price: unknown; image?: string | null; available?: boolean | null },
  pagePath: string,
  description: string,
): JsonLd | null {
  if (typeof p.price !== 'number' || !Number.isFinite(p.price)) return null;
  return productJsonLd({
    name: p.name,
    description,
    image: p.image ? absoluteUrl(p.image, site) : undefined,
    url: absoluteUrl(pagePath, site),
    sku: p.filename,
    price: p.price,
    available: p.available !== false,
    offerUrl: absoluteUrl(`/product-page/${p.filename}/`, site),
  });
}
