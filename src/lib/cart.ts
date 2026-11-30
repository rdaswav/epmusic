// C-20: multi-item orders (the back end of the shopping cart).
//
// The cart itself lives in the browser (task A-26). The server never trusts it: every line is checked against the
// catalogue and the settings here, prices and names come from the catalogue only, and the same rules are applied
// again when the webhook has to rebuild an order from the session metadata.
//
// Pure module: only type imports, plus the perusal key helper and the metadata limits.
//
// Shapes (deliverables/H-cart-api.md):
//   request   items: [{ sku, performances?, musical? }]   (1 to 8 lines; JSON array, or a JSON string in a form post)
//   metadata  items: "<n>", item_1 .. item_<n>: "sku|performances|musical" (empty parts for what a line has not)
//   order     items_json: one OrderItem per product line ({ sku, quantity: 1, unitAmount, performances?, musical? }),
//             each package with extra performances followed by its extra line ({ sku: <licence sku>, quantity,
//             unitAmount, extraFor: <package sku> }).
import type { Catalogue, CatalogueProduct } from './catalogue';
import type { OrderItem, OrderRow } from './db';
import { STRIPE_METADATA } from './checkout-form';
import { perusalObjectKey } from './links';

/** Most products in one order (owner's decision, C-20). */
export const MAX_CART_ITEMS = 8;
const SKU_RE = /^[a-z0-9][a-z0-9-]{0,199}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

/**
 * Messages for cart problems. NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-20], golden/allowlist.json),
 * except `notAvailable` and the performance messages, which are the existing checkout wording.
 */
export const CART_TEXT = {
  empty: 'Your cart is empty.',
  badItems: 'Sorry, we could not read your cart. Please reload the page and try again.',
  tooMany: 'Your cart can hold up to {max} items.',
  notAvailable: 'That product is not available.',
  notInCart: 'That product cannot be bought from the cart.',
  duplicate: 'That product is already in your cart.',
  packagePerMusical: 'Your cart already has a package for {musical}.',
  perusalWithPackage: 'The perusal script for {musical} is not needed because its package is in your cart (the perusal fee is credited against the package). Please remove the perusal script.',
  chooseMusical: 'Please choose a musical.',
  musicalUnavailable: 'That musical is not available as a perusal script.',
  performancesWhole: 'Performances must be a whole number of 1 or more.',
  performancesMax: 'Performances cannot be more than {max}.',
} as const;

/** Machine-readable reason per field, next to the message (the page may use either). */
export type CartErrorCode =
  | 'empty' | 'bad_items' | 'too_many' | 'not_available' | 'not_in_cart' | 'duplicate' | 'package_per_musical'
  | 'perusal_with_package' | 'musical_required' | 'musical_unavailable' | 'performances';

export interface CartLineInput { sku: string; performances?: number; musical?: string }

/** One validated cart line. */
export interface ResolvedLine {
  product: CatalogueProduct;
  /** Package: the performances its licence covers (included plus extra). Other kinds: null. */
  performances: number | null;
  /** Package: extra performances bought on top of the included ones (0 when none). */
  extra: number;
  /** Perusal: the chosen musical's slug and title (both from the catalogue mapping). */
  musical: string | null;
  musicalTitle: string | null;
}

export interface CartProblems { errors: Record<string, string>; codes: Record<string, CartErrorCode> }

const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));

/** True when the request is a cart: it has `items` and no `sku` (a request with a `sku` is the single-product shape, C-02..C-19). */
export function isCartRequest(raw: Record<string, unknown>): boolean {
  const sku = raw.sku;
  if (typeof sku === 'string' && sku.trim() !== '') return false;
  return raw.items !== undefined && raw.items !== null && raw.items !== '';
}

/** The posted `items` as a list: a JSON array, or a JSON string holding one (a form post). Null when unreadable. */
export function readItemList(v: unknown): unknown[] | null {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v.length <= 20000) {
    try {
      const j = JSON.parse(v) as unknown;
      return Array.isArray(j) ? j : null;
    } catch { return null; }
  }
  return null;
}

const posInt = (v: unknown): number | null | 'bad' => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : typeof v === 'string' && /^\d{1,4}$/.test(v.trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : 'bad';
};

export interface ResolveOptions {
  /**
   * Rebuilding a paid order from session metadata (the webhook): a product that has since been made unavailable is
   * still delivered (the buyer paid for it); it must still exist and a perusal musical must still be mapped.
   */
  rebuild?: boolean;
}

/** The licence product that prices extra performances (the same rule as single-product checkout). */
export function extraLicenceProduct(catalogue: Catalogue, opts: ResolveOptions = {}): CatalogueProduct | undefined {
  return Object.values(catalogue.products).find((p) => p.kind === 'licence' && (opts.rebuild || p.available));
}

export const includedPerformancesOf = (catalogue: Catalogue): number => Math.max(1, catalogue.licence.includedPerformances ?? 2);

/**
 * Validates a cart against the catalogue and the settings. Never throws: every problem comes back with a field key
 * (`items` for the whole cart, `items.<i>` for a line, `items.<i>.performances` / `items.<i>.musical` for a choice;
 * `<i>` is the 0-based position in the posted list).
 */
export function resolveCart(rawItems: unknown, catalogue: Catalogue, opts: ResolveOptions = {}): { lines: ResolvedLine[] } & CartProblems {
  const errors: Record<string, string> = {};
  const codes: Record<string, CartErrorCode> = {};
  const fail = (field: string, code: CartErrorCode, message: string) => {
    if (!errors[field]) { errors[field] = message; codes[field] = code; }
  };
  const list = readItemList(rawItems);
  if (!list) { fail('items', 'bad_items', CART_TEXT.badItems); return { lines: [], errors, codes }; }
  if (list.length === 0) { fail('items', 'empty', CART_TEXT.empty); return { lines: [], errors, codes }; }
  if (list.length > MAX_CART_ITEMS) {
    fail('items', 'too_many', fill(CART_TEXT.tooMany, { max: MAX_CART_ITEMS }));
    return { lines: [], errors, codes };
  }

  const L = catalogue.licence;
  const included = includedPerformancesOf(catalogue);
  const max = L.maxPerformances;
  const licence = extraLicenceProduct(catalogue, opts);
  const lines: (ResolvedLine | null)[] = [];
  const seen = new Set<string>();
  const packageMusicals = new Map<string, number>();

  list.forEach((entry, i) => {
    const at = `items.${i}`;
    lines.push(null);
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { fail(at, 'bad_items', CART_TEXT.badItems); return; }
    const e = entry as Record<string, unknown>;
    const sku = typeof e.sku === 'string' ? e.sku.trim() : '';
    const product = sku && SKU_RE.test(sku) && Object.hasOwn(catalogue.products, sku) ? catalogue.products[sku] : undefined;
    if (!product || (!opts.rebuild && !product.available)) { fail(at, 'not_available', CART_TEXT.notAvailable); return; }
    // The extra licence is sold through extra performances on a package (or alone, on the old single-product
    // request with a licence number); it is never a cart line of its own.
    if (product.kind === 'licence') { fail(at, 'not_in_cart', CART_TEXT.notInCart); return; }

    let performances: number | null = null;
    let extra = 0;
    let musical: string | null = null;
    let musicalTitle: string | null = null;

    if (product.kind === 'package') {
      performances = included;
      const p = posInt(e.performances);
      if (p === 'bad') { fail(`${at}.performances`, 'performances', CART_TEXT.performancesWhole); return; }
      if (L.performanceCount && p !== null) {
        if (p > max) { fail(`${at}.performances`, 'performances', fill(CART_TEXT.performancesMax, { max })); return; }
        // Below the included count: the package covers it (C-02 rule).
        performances = Math.max(included, p);
      }
      extra = performances - included;
      if (extra > 0 && !licence) { fail(`${at}.performances`, 'not_available', CART_TEXT.notAvailable); return; }
    } else if (product.kind === 'perusal') {
      const m = typeof e.musical === 'string' ? e.musical.trim() : '';
      const choices = (product.perusalScripts ?? []).filter((x) => perusalObjectKey(product, x.musical) !== null);
      if (choices.length === 0) { fail(at, 'not_available', CART_TEXT.notAvailable); return; }
      const chosen = m && SLUG_RE.test(m) ? choices.find((x) => x.musical === m) : undefined;
      if (!chosen) {
        if (m) fail(`${at}.musical`, 'musical_unavailable', CART_TEXT.musicalUnavailable);
        else fail(`${at}.musical`, 'musical_required', CART_TEXT.chooseMusical);
        return;
      }
      musical = chosen.musical;
      musicalTitle = chosen.musicalTitle;
    }
    // Choreography (and every other kind): one of it, nothing to choose. Stray performances or musical are ignored,
    // as on the single-product request (C-17).

    const identity = product.kind === 'perusal' ? `${product.sku}|${musical}` : product.sku;
    if (seen.has(identity)) { fail(at, 'duplicate', CART_TEXT.duplicate); return; }
    seen.add(identity);
    if (product.kind === 'package') {
      const key = product.musical || product.sku;
      if (packageMusicals.has(key)) {
        fail(at, 'package_per_musical', fill(CART_TEXT.packagePerMusical, { musical: product.musicalTitle || product.name }));
        return;
      }
      packageMusicals.set(key, i);
    }
    lines[i] = { product, performances, extra, musical, musicalTitle };
  });

  // Each package's licence is found again on a retry by its musical, so with more than one package in the cart every
  // package must name its musical (all do today; a package without one is only sold on its own).
  const packages = lines.flatMap((l, i) => (l && l.product.kind === 'package' ? [{ l, i }] : []));
  if (packages.length > 1) {
    for (const { l, i } of packages) if (!l.product.musical) fail(`items.${i}`, 'not_available', CART_TEXT.notAvailable);
  }

  // A perusal script with the package of the same musical: refused (the perusal fee is credited against the package).
  lines.forEach((l, i) => {
    if (!l || l.product.kind !== 'perusal' || !l.musical) return;
    if (packageMusicals.has(l.musical)) {
      fail(`items.${i}`, 'perusal_with_package', fill(CART_TEXT.perusalWithPackage, { musical: l.musicalTitle || l.musical }));
    }
  });

  if (Object.keys(errors).length) return { lines: [], errors, codes };
  return { lines: lines as ResolvedLine[], errors, codes };
}

/** Stripe line items and order items for validated lines: one line per product, each package's extra line after it. */
export function cartItems(lines: ResolvedLine[], catalogue: Catalogue, opts: ResolveOptions = {}) {
  const cur = catalogue.currency;
  const licence = extraLicenceProduct(catalogue, opts);
  const stripeLines: { quantity: number; price_data: Record<string, unknown> }[] = [];
  const items: OrderItem[] = [];
  const push = (p: CatalogueProduct, quantity: number, description: string | null, item: OrderItem) => {
    stripeLines.push({
      quantity,
      price_data: { currency: cur, unit_amount: p.unitAmount, product_data: description ? { name: p.name, description } : { name: p.name } },
    });
    items.push(item);
  };
  for (const l of lines) {
    const p = l.product;
    const item: OrderItem = { sku: p.sku, quantity: 1, unitAmount: p.unitAmount };
    if (p.kind === 'package' && l.performances !== null) item.performances = l.performances;
    if (p.kind === 'perusal' && l.musical) item.musical = l.musical;
    // The perusal line names the musical on Stripe's page (as the single-product checkout does).
    push(p, 1, p.kind === 'perusal' ? l.musicalTitle : null, item);
    if (p.kind === 'package' && l.extra > 0) {
      if (!licence) throw new Error('extra performances without a licence product');
      // One extra line per package, described with the package's musical so two packages' extras can be told apart.
      push(licence, l.extra, p.musicalTitle || p.name, { sku: licence.sku, quantity: l.extra, unitAmount: licence.unitAmount, extraFor: p.sku });
    }
  }
  return { stripeLines, items, amountTotal: items.reduce((s, i) => s + i.unitAmount * i.quantity, 0) };
}

// ------------------------------------------------------------ metadata

const SEP = '|';

/** item_1..item_n ("sku|performances|musical") plus `items` (the count). Throws if a value would not fit Stripe's limits. */
export function encodeCartMetadata(lines: ResolvedLine[]): Record<string, string> {
  if (lines.length < 1 || lines.length > MAX_CART_ITEMS) throw new Error('cart has no lines or too many');
  const md: Record<string, string> = { items: String(lines.length) };
  lines.forEach((l, i) => {
    const sku = l.product.sku;
    if (sku.includes(SEP) || (l.musical ?? '').includes(SEP)) throw new Error('cart value contains the separator');
    const v = [sku, l.product.kind === 'package' && l.performances !== null ? String(l.performances) : '', l.musical ?? ''].join(SEP);
    if ([...v].length > STRIPE_METADATA.maxValueLength) throw new Error(`cart line ${i + 1} does not fit in Stripe metadata`);
    md[`item_${i + 1}`] = v;
  });
  return md;
}

export class CartMetadataError extends Error {}

/**
 * The cart lines in session (or invoice) metadata, as request lines to resolve again. Null when the metadata has no
 * cart (a single-product session). Throws CartMetadataError for a malformed cart (never guessed at).
 */
export function decodeCartMetadata(md: Record<string, string | undefined> | null | undefined): CartLineInput[] | null {
  const n = md?.items;
  if (n === undefined) return null;
  if (typeof n !== 'string' || !/^[1-9]\d?$/.test(n) || Number(n) > MAX_CART_ITEMS) throw new CartMetadataError('bad cart count');
  const out: CartLineInput[] = [];
  for (let i = 1; i <= Number(n); i++) {
    const v = md?.[`item_${i}`];
    if (typeof v !== 'string') throw new CartMetadataError(`cart line ${i} missing`);
    const parts = v.split(SEP);
    if (parts.length !== 3) throw new CartMetadataError(`cart line ${i} malformed`);
    const [sku, perf, musical] = parts;
    if (!SKU_RE.test(sku)) throw new CartMetadataError(`cart line ${i} sku malformed`);
    if (perf && !/^\d{1,2}$/.test(perf)) throw new CartMetadataError(`cart line ${i} performances malformed`);
    if (musical && !SLUG_RE.test(musical)) throw new CartMetadataError(`cart line ${i} musical malformed`);
    const line: CartLineInput = { sku };
    if (perf) line.performances = Number(perf);
    if (musical) line.musical = musical;
    out.push(line);
  }
  if (md?.[`item_${Number(n) + 1}`] !== undefined) throw new CartMetadataError('more cart lines than the count');
  return out;
}

// ------------------------------------------------------------ reading an order's lines

/** A product line of a stored order, with what fulfilment needs to deliver it. */
export interface OrderLine {
  /** Position among the order's product lines (0-based). */
  index: number;
  sku: string;
  product: CatalogueProduct;
  /** Package (and the single licence product): the performances its licence covers. Else null. */
  performances: number | null;
  /** Perusal: the chosen musical slug, else null. */
  musical: string | null;
  /** Extra performances (licence product quantity) attached to this line. */
  extra: number;
}

/** Stored items as an array, or [] when unreadable. */
export function parseOrderItems(order: Pick<OrderRow, 'items_json'>): OrderItem[] {
  try {
    const v = JSON.parse(order.items_json) as unknown;
    return Array.isArray(v) ? (v as OrderItem[]).filter((i) => i && typeof i.sku === 'string') : [];
  } catch { return []; }
}

const productOf = (catalogue: Catalogue, sku: string) => (Object.hasOwn(catalogue.products, sku) ? catalogue.products[sku] : undefined);

/**
 * The product lines of an order (extra-performance lines folded into their package), for every order shape:
 *   - C-20 carts: items without `extraFor`; a package carries `performances`, a perusal `musical`;
 *   - older single-product orders: items[0] is the product; a licence item after it is the package's extra
 *     performances; the performances and the perusal musical are on the order row.
 * Items whose sku is no longer in the catalogue are not lines; their skus are listed in `unknown`.
 */
export function orderLines(
  order: Pick<OrderRow, 'items_json' | 'performances' | 'perusal_musical'>, catalogue: Catalogue,
): { lines: OrderLine[]; unknown: string[] } {
  const items = parseOrderItems(order);
  const lines: OrderLine[] = [];
  const unknown: string[] = [];
  const bySku = new Map<string, OrderLine>();
  items.forEach((it, i) => {
    const product = productOf(catalogue, it.sku);
    const legacyExtra = !it.extraFor && i > 0 && product?.kind === 'licence';
    if (it.extraFor || legacyExtra) {
      const owner = it.extraFor ? bySku.get(it.extraFor) : lines[0];
      if (owner) owner.extra += Number.isInteger(it.quantity) ? it.quantity : 0;
      return;
    }
    if (!product) { unknown.push(it.sku); return; }
    const first = lines.length === 0 && i === 0;
    const needsCount = product.kind === 'package' || product.kind === 'licence';
    const perf = Number.isInteger(it.performances) && (it.performances as number) >= 1 ? it.performances as number
      : first && needsCount ? order.performances : null;
    const musical = product.kind === 'perusal'
      ? (typeof it.musical === 'string' && it.musical ? it.musical : first ? order.perusal_musical ?? null : null) : null;
    const line: OrderLine = { index: lines.length, sku: it.sku, product, performances: needsCount ? perf : null, musical, extra: 0 };
    lines.push(line);
    if (!bySku.has(it.sku)) bySku.set(it.sku, line);
  });
  return { lines, unknown };
}
