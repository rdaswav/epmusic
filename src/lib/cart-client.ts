// A-26: the shopping cart in the browser.
//
// The cart is a list of lines in localStorage: { sku, performances? (package), musical? (perusal script) }. It never
// holds a price or a name. Prices, names and totals on the pages come from the catalogue data the page embeds
// (`CartDisplay`, built from the product documents at build time) and are SHOWN ONLY: the Worker rebuilds every
// order from its own catalogue and settings (deliverables/H-cart-api.md) and never trusts a number from here.
//
// Storage may be missing or blocked (private browsing, a policy, a full disk): every access is in try/catch, and the
// cart then lives in memory for the page view. Nothing here throws.
//
// Pure module (no DOM except the optional window events), so the unit tests run it with a fake store.
import { formatPrice } from './format';

export const CART_KEY = 'epmusic-cart';
export const CART_EVENT = 'epmusic:cart';
/** Same limit as the Worker (MAX_CART_ITEMS in src/lib/cart.ts); the Worker checks it again. */
export const CART_MAX_LINES = 8;

export interface CartLine { sku: string; performances?: number; musical?: string }

/** What the pages know about a product, for display only. */
export interface DisplayProduct {
  name: string;
  /** Dollars, from the product document; null when the price is not a plain number. */
  price: number | null;
  kind: string;
  /** The musical's content slug and title (package, choreography), else null. */
  musical: string | null;
  musicalTitle: string | null;
  /** Perusal product: the musicals it can be bought for (slug to title). */
  musicals?: Record<string, string>;
}

export interface CartDisplay {
  products: Record<string, DisplayProduct>;
  /** The additional performing rights licence price (dollars), which prices a package's extra performances. */
  extraPrice: number | null;
  included: number;
  max: number;
  /** Site settings: does the buyer choose a number of performances at all? */
  performanceCount: boolean;
}

export type StoreLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const SKU_RE = /^[a-z0-9][a-z0-9-]{0,199}$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

/** Reads a stored cart value defensively: anything unreadable gives an empty cart, unknown keys are dropped. */
export function parseCart(raw: string | null | undefined): CartLine[] {
  if (!raw) return [];
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return []; }
  const list = Array.isArray(data) ? data : (data as { items?: unknown } | null)?.items;
  if (!Array.isArray(list)) return [];
  const out: CartLine[] = [];
  for (const e of list) {
    if (out.length >= CART_MAX_LINES) break;
    if (!e || typeof e !== 'object') continue;
    const r = e as Record<string, unknown>;
    if (typeof r.sku !== 'string' || !SKU_RE.test(r.sku)) continue;
    const line: CartLine = { sku: r.sku };
    if (typeof r.performances === 'number' && Number.isInteger(r.performances) && r.performances >= 1 && r.performances <= 99) line.performances = r.performances;
    if (typeof r.musical === 'string' && SLUG_RE.test(r.musical)) line.musical = r.musical;
    out.push(line);
  }
  return out;
}

// ------------------------------------------------------------------ storage

let memory: string | null = null;

/** The browser's localStorage, or null when it is missing or blocked. */
function browserStore(): StoreLike | null {
  try {
    const s = (globalThis as { localStorage?: StoreLike }).localStorage;
    return s ?? null;
  } catch { return null; }
}

/**
 * The cart. With a working store the store is the truth; with none (or one that throws) the cart kept in memory for
 * this page view is used.
 */
export function readCart(store: StoreLike | null = browserStore()): CartLine[] {
  if (store) {
    try { return parseCart(store.getItem(CART_KEY)); } catch { /* fall through to memory */ }
  }
  return parseCart(memory);
}

/** Saves the cart; always keeps the in-memory copy. Returns whether it reached the store. */
export function writeCart(lines: CartLine[], store: StoreLike | null = browserStore()): boolean {
  const raw = JSON.stringify({ items: lines });
  memory = raw;
  if (!store) return false;
  try { store.setItem(CART_KEY, raw); return true; } catch { return false; }
}

export function clearCart(store: StoreLike | null = browserStore()): void {
  memory = null;
  if (!store) return;
  try { store.removeItem(CART_KEY); } catch { /* nothing to do */ }
}

/** Test helper: forget the in-memory copy. */
export function forgetMemory(): void { memory = null; }

/** Tells this page (and, through the `storage` event, other tabs) that the cart changed. */
export function announce(): void {
  try { window.dispatchEvent(new CustomEvent(CART_EVENT)); } catch { /* no window */ }
}

/** Calls `cb` when the cart changes in this page or in another tab. Returns a function that stops listening. */
export function onCartChange(cb: () => void): () => void {
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === CART_KEY) cb(); };
  try {
    window.addEventListener(CART_EVENT, cb);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(CART_EVENT, cb); window.removeEventListener('storage', onStorage); };
  } catch { return () => {}; }
}

// ------------------------------------------------------------------ rules (the same ones the Worker applies)

/** A line's identity: the sku, except a perusal script, which is the script of one musical. */
export function lineIdentity(line: CartLine, display: CartDisplay): string {
  return display.products[line.sku]?.kind === 'perusal' ? `${line.sku}|${line.musical ?? ''}` : line.sku;
}

export type AddFailure = 'duplicate' | 'too_many' | 'unknown' | 'musical';

/** Adds a line unless it is already there (no quantities), the cart is full or the product is unknown. */
export function addLine(lines: CartLine[], line: CartLine, display: CartDisplay): { lines: CartLine[]; failure?: AddFailure } {
  const product = display.products[line.sku];
  if (!product || product.kind === 'licence') return { lines, failure: 'unknown' };
  if (product.kind === 'perusal' && !(line.musical && product.musicals && Object.hasOwn(product.musicals, line.musical))) return { lines, failure: 'musical' };
  const id = lineIdentity(line, display);
  if (lines.some((l) => lineIdentity(l, display) === id)) return { lines, failure: 'duplicate' };
  if (lines.length >= CART_MAX_LINES) return { lines, failure: 'too_many' };
  const clean: CartLine = { sku: line.sku };
  if (product.kind === 'package' && display.performanceCount) {
    clean.performances = clampPerformances(line.performances, display);
  }
  if (product.kind === 'perusal') clean.musical = line.musical;
  return { lines: [...lines, clean] };
}

export function removeLine(lines: CartLine[], index: number): CartLine[] {
  return lines.filter((_, i) => i !== index);
}

export function clampPerformances(n: number | undefined, display: CartDisplay): number {
  const v = Number.isInteger(n) ? (n as number) : display.included;
  // #57: 1 is offered too; it is priced and licensed as the included count (see extraPerformances and the Worker).
  return Math.min(display.max, Math.max(1, v));
}

export function setPerformances(lines: CartLine[], index: number, n: number, display: CartDisplay): CartLine[] {
  return lines.map((l, i) => (i === index && display.products[l.sku]?.kind === 'package' ? { ...l, performances: clampPerformances(n, display) } : l));
}

export type ProblemCode = 'unknown' | 'duplicate' | 'package_per_musical' | 'perusal_with_package';
export interface LineProblem { code: ProblemCode; musicalTitle: string }

/**
 * Problems the Worker would refuse, found early so the buyer can fix them on the cart page (keyed by line index):
 * a product that is no longer sold, a repeated product, a second package for one musical, and a perusal script
 * together with its musical's package (the perusal fee is credited against the package).
 */
export function lineProblems(lines: CartLine[], display: CartDisplay): Record<number, LineProblem> {
  const out: Record<number, LineProblem> = {};
  const seen = new Set<string>();
  const packages = new Map<string, number>();
  lines.forEach((l, i) => {
    const p = display.products[l.sku];
    if (!p || p.kind === 'licence') { out[i] = { code: 'unknown', musicalTitle: '' }; return; }
    const id = lineIdentity(l, display);
    if (seen.has(id)) { out[i] = { code: 'duplicate', musicalTitle: '' }; return; }
    seen.add(id);
    if (p.kind === 'package') {
      const key = p.musical || l.sku;
      if (packages.has(key)) { out[i] = { code: 'package_per_musical', musicalTitle: p.musicalTitle || p.name }; return; }
      packages.set(key, i);
    }
  });
  lines.forEach((l, i) => {
    const p = display.products[l.sku];
    if (out[i] || !p || p.kind !== 'perusal' || !l.musical) return;
    if (packages.has(l.musical)) out[i] = { code: 'perusal_with_package', musicalTitle: p.musicals?.[l.musical] ?? l.musical };
  });
  return out;
}

// ------------------------------------------------------------------ display amounts (never sent to the Worker)

/** Extra performances on a package line (above the included count). */
export function extraPerformances(line: CartLine, display: CartDisplay): number {
  if (display.products[line.sku]?.kind !== 'package' || !display.performanceCount) return 0;
  return Math.max(0, clampPerformances(line.performances, display) - display.included);
}

/** A line's amount in dollars (a package includes its extra performances), or null when a price is not a number. */
export function lineAmount(line: CartLine, display: CartDisplay): number | null {
  const p = display.products[line.sku];
  if (!p || p.price === null) return null;
  const extra = extraPerformances(line, display);
  if (extra > 0 && display.extraPrice === null) return null;
  return p.price + extra * (display.extraPrice ?? 0);
}

export function orderAmount(lines: CartLine[], display: CartDisplay): number | null {
  let sum = 0;
  for (const l of lines) {
    const a = lineAmount(l, display);
    if (a === null) return null;
    sum += a;
  }
  return Math.round(sum * 100) / 100;
}

/** "$250", "$25.50" (the same format as every other price on the site). */
export const money = (n: number | null): string => (n === null ? '' : formatPrice(Math.round(n * 100) / 100));

// ------------------------------------------------------------------ what is posted

/** The `items` the Worker reads: a package's performances, a perusal script's musical; no price, no name. */
export function itemsPayload(lines: CartLine[], display: CartDisplay): CartLine[] {
  return lines.map((l) => {
    const p = display.products[l.sku];
    const o: CartLine = { sku: l.sku };
    if (p?.kind === 'package' && display.performanceCount) o.performances = clampPerformances(l.performances, display);
    if (p?.kind === 'perusal' && l.musical) o.musical = l.musical;
    return o;
  });
}

/**
 * The API's field errors for a cart (`items`, `items.<i>`, `items.<i>.performances`, `items.<i>.musical`), grouped:
 * `whole` for `items`, and a list of messages per line index.
 */
export function groupCartErrors(errors: Record<string, string> | null | undefined): { whole: string; lines: Record<number, string[]>; rest: Record<string, string> } {
  const out = { whole: '', lines: {} as Record<number, string[]>, rest: {} as Record<string, string> };
  for (const [key, message] of Object.entries(errors ?? {})) {
    if (key === 'items') { out.whole = message; continue; }
    const m = /^items\.(\d{1,2})(?:\.(?:performances|musical))?$/.exec(key);
    if (m) { (out.lines[Number(m[1])] ??= []).push(message); continue; }
    out.rest[key] = message;
  }
  return out;
}

// ------------------------------------------------------------------ building the display data (build time)

interface ProductDoc {
  _sys: { filename: string };
  name: string;
  price?: number | string | null;
  kind?: string | null;
  musical?: { title?: string | null; _sys?: { filename?: string | null } | null } | null;
  perusalScripts?: ReadonlyArray<{ musical?: { title?: string | null; _sys?: { filename?: string | null } | null } | null; file?: string | null } | null> | null;
}

/** Builds the display data from the product documents (the site's one source of prices) and Site settings. */
export function buildCartDisplay(
  products: ProductDoc[], licence: { price?: number | string | null } | null | undefined,
  settings: { licence?: { performanceCount?: boolean | null; includedPerformances?: number | null; maxPerformances?: number | null } | null },
): CartDisplay {
  const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const out: Record<string, DisplayProduct> = {};
  for (const p of products) {
    const musicals: Record<string, string> = {};
    if (p.kind === 'perusal') {
      for (const e of p.perusalScripts ?? []) {
        const slug = e?.musical?._sys?.filename;
        if (slug && e?.musical?.title && e.file?.trim() && !Object.hasOwn(musicals, slug)) musicals[slug] = e.musical.title;
      }
    }
    out[p._sys.filename] = {
      name: p.name, price: num(p.price), kind: p.kind ?? '',
      musical: p.musical?._sys?.filename ?? null, musicalTitle: p.musical?.title ?? null,
      ...(p.kind === 'perusal' ? { musicals } : {}),
    };
  }
  const L = settings.licence ?? {};
  const included = Math.max(1, L.includedPerformances ?? 1);
  return {
    products: out, extraPrice: num(licence?.price), included,
    max: Math.max(included, L.maxPerformances ?? included), performanceCount: !!L.performanceCount,
  };
}
