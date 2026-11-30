// Pure Checkout Session builder: validated input + catalogue -> Stripe params.
// Every amount, name and currency comes from the catalogue. Request input only
// selects a sku and a count; nothing else in it is ever read.
import type { Catalogue, CatalogueProduct } from './catalogue';
import type { OrderItem } from './db';
import { perusalObjectKey } from './links';
import {
  cartItems, encodeCartMetadata, includedPerformancesOf, isCartRequest, resolveCart, type CartErrorCode, type ResolvedLine,
} from './cart';
import {
  answersMetadata, asksDatesAndVenue, combinedDetails, fitMetadata, formText, validateAnswers,
  type CheckoutAnswers,
} from './checkout-form';

/**
 * New UI strings (not site copy). Kept together so they can move to settings
 * later. See DECISIONS.md [C-02].
 */
export const CHECKOUT_TEXT = {
  schoolLabel: 'School or organisation name',
  licenceNumberLabel: 'Existing licence number (if you have one)',
  datesAndVenueLabel: 'Performance dates and venue',
  noGstFooter: 'No GST has been charged.',
  taxInvoiceDescription: 'Tax Invoice',
  abnLabel: 'ABN',
  /** C-14: text/plain 400 bodies for the perusal musical choice. New wording, needs client approval. */
  chooseMusical: 'Please choose a musical.',
  musicalUnavailable: 'That musical is not available as a perusal script.',
} as const;

export const LICENCE_NUMBER_RE = /^EP-\d{4}-\d{4}$/;
/** A musical's content slug, as posted by the buy panel. Anything else is refused before the catalogue lookup. */
export const MUSICAL_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,99}$/;

export class CheckoutInputError extends Error {}

/**
 * C-17: one or more form fields are wrong. `errors` maps a field name (school, contactName, email, howHeard,
 * howHeardOther, performances, musical, ...) to a short plain message; `message` is those messages, one per line.
 */
export class CheckoutFieldErrors extends CheckoutInputError {
  readonly errors: Record<string, string>;
  /** C-20: cart requests also name the reason per field (deliverables/H-cart-api.md). */
  readonly codes?: Record<string, string>;
  constructor(errors: Record<string, string>, codes?: Record<string, CartErrorCode | string>) {
    super(Object.values(errors).join('\n'));
    this.errors = errors;
    if (codes && Object.keys(codes).length) this.codes = codes;
  }
}

export interface CheckoutInput {
  sku: string;
  performances?: number;
  licenceNumber?: string;
  /** Perusal sku: the chosen musical's slug (checked against the catalogue mapping in buildCheckout). */
  musical?: string;
}

/** Fallback when settings.licence.includedPerformances is unset. */
export const DEFAULT_INCLUDED_PERFORMANCES = 2;

export interface BuiltCheckout {
  params: Record<string, unknown>;
  items: OrderItem[];
  amountTotal: number;
  performances: number;
  includedPerformances: number;
  /** Perusal only: the validated musical slug. */
  perusalMusical?: string;
  /** C-17: the validated answers to the checkout questions (dates and venue only for packages and licences). */
  answers: CheckoutAnswers;
  /** The dates and venue as one text (orders.performance_details, for older readers); null when neither was given. */
  performanceDetails: string | null;
  /** C-20: true for a cart request (`items`), false for the single-product request. */
  cart: boolean;
  /** C-20 cart requests: the validated lines, in the posted order. */
  lines?: ResolvedLine[];
}

/** C-20: where a buyer who cancels a cart checkout goes back to (the buy page; A-26 may refine it). */
export const CART_CANCEL_PATH = '/shopprimaryschoolmusicals/';

/** Refuses anything but a test key unless STRIPE_LIVE_ALLOWED is "true". */
export function assertKeyAllowed(key: string | undefined, liveAllowed: string | undefined): string {
  if (!key) throw new Error('STRIPE_SECRET_KEY is not set');
  if (liveAllowed !== 'true' && !key.startsWith('sk_test_')) {
    throw new Error('Refusing to use a non-test Stripe key while STRIPE_LIVE_ALLOWED is not "true"');
  }
  return key;
}

/** Validates raw (JSON or form) values. Unknown properties are dropped. */
export function parseCheckoutInput(raw: Record<string, unknown>): CheckoutInput {
  const sku = typeof raw.sku === 'string' ? raw.sku.trim() : '';
  if (!sku) throw new CheckoutInputError('Missing product.');
  const out: CheckoutInput = { sku };

  const p = raw.performances;
  if (p !== undefined && p !== null && p !== '') {
    const n = typeof p === 'number' ? p : typeof p === 'string' && /^\d{1,4}$/.test(p.trim()) ? Number(p) : NaN;
    if (!Number.isInteger(n) || n < 1) throw new CheckoutFieldErrors({ performances: 'Performances must be a whole number of 1 or more.' });
    out.performances = n;
  }

  const l = raw.licenceNumber;
  if (typeof l === 'string' && l.trim() !== '') {
    const v = l.trim().toUpperCase();
    if (!LICENCE_NUMBER_RE.test(v)) throw new CheckoutInputError('Licence number must look like EP-2026-0001.');
    out.licenceNumber = v;
  }

  const m = raw.musical;
  if (typeof m === 'string' && m.trim() !== '') {
    const v = m.trim();
    // Not a slug shape: refuse here rather than echo or look it up.
    if (!MUSICAL_SLUG_RE.test(v)) throw new CheckoutFieldErrors({ musical: CHECKOUT_TEXT.musicalUnavailable });
    out.musical = v;
  }
  return out;
}

const line = (p: CatalogueProduct, quantity: number, currency: string, description?: string) => ({
  quantity,
  price_data: {
    currency, unit_amount: p.unitAmount,
    product_data: description ? { name: p.name, description } : { name: p.name },
  },
});

/** Perusal musicals a buyer can choose: mapped, with a file name that is a safe key. */
export function perusalChoices(product: CatalogueProduct) {
  return (product.perusalScripts ?? []).filter((e) => perusalObjectKey(product, e.musical) !== null);
}

export function buildCheckout(
  rawInput: Record<string, unknown>,
  catalogue: Catalogue,
  opts: { siteUrl: string; orderId: string; answers?: CheckoutAnswers },
): BuiltCheckout {
  // C-20: a cart (`items`, no `sku`). The single-product request below is unchanged.
  if (isCartRequest(rawInput)) return buildCartCheckout(rawInput, catalogue, opts);
  const input = parseCheckoutInput(rawInput);
  const product = Object.hasOwn(catalogue.products, input.sku) ? catalogue.products[input.sku] : undefined;
  if (!product || !product.available) throw new CheckoutInputError('That product is not available.');

  // C-14: a perusal purchase is for one musical, chosen on the buy page and checked against the catalogue mapping.
  let perusalMusical: string | undefined;
  let perusalTitle: string | undefined;
  const fieldErrors: Record<string, string> = {};
  if (product.kind === 'perusal') {
    const choices = perusalChoices(product);
    if (choices.length === 0) throw new CheckoutInputError('That product is not available.');
    const chosen = input.musical ? choices.find((e) => e.musical === input.musical) : undefined;
    if (chosen) {
      perusalMusical = chosen.musical;
      // The title is the catalogue's, never the request's.
      perusalTitle = chosen.musicalTitle;
    } else {
      fieldErrors.musical = input.musical ? CHECKOUT_TEXT.musicalUnavailable : CHECKOUT_TEXT.chooseMusical;
    }
  }

  // C-17: the questions asked on our buy page. Invoice requests validate their own copy and pass `answers`.
  let answers: CheckoutAnswers | null;
  if (opts.answers) {
    const a = opts.answers;
    answers = asksDatesAndVenue(product.kind) ? a : { ...a, performanceDates: null, performanceVenue: null };
  } else {
    const v = validateAnswers(rawInput, product.kind, formText(catalogue.checkoutForm));
    answers = v.answers;
    Object.assign(fieldErrors, v.errors);
  }
  // Every wrong field at once, in page order (the musical choice comes first on the page).
  if (!answers || Object.keys(fieldErrors).length) throw new CheckoutFieldErrors(fieldErrors);

  const cur = catalogue.currency;
  const L = catalogue.licence;
  const max = L.maxPerformances;
  const included = Math.max(1, L.includedPerformances ?? DEFAULT_INCLUDED_PERFORMANCES);
  const licenceSku = Object.values(catalogue.products).find((p) => p.kind === 'licence' && p.available);

  const items: OrderItem[] = [];
  const lines: ReturnType<typeof line>[] = [];
  const add = (p: CatalogueProduct, q: number) => {
    lines.push(line(p, q, cur, p.sku === product.sku ? perusalTitle : undefined));
    items.push({ sku: p.sku, quantity: q, unitAmount: p.unitAmount });
  };

  let performances = 1;
  let licenceNumber: string | undefined;

  if (product.kind === 'package') {
    performances = included;
    if (L.performanceCount && input.performances !== undefined) {
      if (input.performances > max) throw new CheckoutFieldErrors({ performances: `Performances cannot be more than ${max}.` });
      performances = Math.max(included, input.performances);
    }
    add(product, 1);
    if (performances > included) {
      if (!licenceSku) throw new CheckoutInputError('Extra performances are not available.');
      add(licenceSku, performances - included);
    }
  } else if (product.kind === 'licence') {
    if (L.performanceCount && input.performances !== undefined) {
      if (input.performances > max) throw new CheckoutFieldErrors({ performances: `Performances cannot be more than ${max}.` });
      performances = input.performances;
    }
    licenceNumber = input.licenceNumber;
    add(product, performances);
  } else {
    add(product, 1);
  }

  const amountTotal = items.reduce((s, i) => s + i.unitAmount * i.quantity, 0);

  // C-17: school, performances, dates and venue are asked on our own page (kept in the metadata below), so the
  // only Stripe field left is the optional existing licence number on an extra licence.
  const customFields: { key: string; label: { type: 'custom'; custom: string }; type: 'text'; optional: boolean }[] = [];
  if (product.kind === 'licence' && !licenceNumber && L.extraLicenceByNumber) {
    customFields.push({ key: 'licencenumber', label: { type: 'custom', custom: CHECKOUT_TEXT.licenceNumberLabel }, type: 'text', optional: true });
  }

  const metadata: Record<string, string> = {
    sku: product.sku,
    performances: String(performances),
    includedPerformances: String(included),
    orderId: opts.orderId,
    ...answersMetadata(answers),
  };
  if (licenceNumber) metadata.licenceNumber = licenceNumber;
  if (perusalMusical) metadata.perusalMusical = perusalMusical;

  const b = catalogue.business;
  const invoiceData: Record<string, unknown> = { metadata: { orderId: opts.orderId } };
  if (b.gstRegistered) invoiceData.description = CHECKOUT_TEXT.taxInvoiceDescription;
  else invoiceData.footer = CHECKOUT_TEXT.noGstFooter;
  if (b.abn) invoiceData.custom_fields = [{ name: CHECKOUT_TEXT.abnLabel, value: b.abn }];

  const site = opts.siteUrl.replace(/\/+$/, '');
  const params = {
    mode: 'payment',
    line_items: lines,
    allow_promotion_codes: true,
    // The contact person's address: Stripe sends its receipt there and shows it fixed on its page.
    customer_email: answers.email,
    ...(customFields.length ? { custom_fields: customFields } : {}),
    invoice_creation: { enabled: true, invoice_data: invoiceData },
    metadata: fitMetadata(metadata),
    // Literal placeholder: Stripe substitutes the session id.
    success_url: `${site}/thank-you?session_id={CHECKOUT_SESSION_ID}`,
    // C-18: a perusal script is bought from the musical's page, so a buyer who cancels returns to its perusal block.
    cancel_url: perusalMusical ? `${site}/${encodeURIComponent(perusalMusical)}/#perusal` : `${site}/product-page/${encodeURIComponent(product.sku)}`,
  };

  return {
    params, items, amountTotal, performances, includedPerformances: included, perusalMusical,
    answers, performanceDetails: combinedDetails(answers), cart: false,
  };
}

/** Invoice settings shared by every checkout session (C-02). */
function invoiceCreation(catalogue: Catalogue, orderId: string) {
  const b = catalogue.business;
  const invoiceData: Record<string, unknown> = { metadata: { orderId } };
  if (b.gstRegistered) invoiceData.description = CHECKOUT_TEXT.taxInvoiceDescription;
  else invoiceData.footer = CHECKOUT_TEXT.noGstFooter;
  if (b.abn) invoiceData.custom_fields = [{ name: CHECKOUT_TEXT.abnLabel, value: b.abn }];
  return { enabled: true, invoice_data: invoiceData };
}

/**
 * C-20: a cart of 1 to 8 products in one Checkout Session. Every line is validated against the catalogue and the
 * settings (resolveCart); the answers are asked once for the order (dates and venue when any line is a package).
 * Stripe gets one line per product plus one extra-performance line per package with extra performances, all priced
 * from the catalogue. Every problem is reported at once as field errors with codes.
 */
export function buildCartCheckout(
  rawInput: Record<string, unknown>,
  catalogue: Catalogue,
  opts: { siteUrl: string; orderId: string; answers?: CheckoutAnswers },
): BuiltCheckout {
  const r = resolveCart(rawInput.items, catalogue);
  const errors: Record<string, string> = { ...r.errors };
  const codes: Record<string, string> = { ...r.codes };
  const hasPackage = r.lines.some((l) => l.product.kind === 'package');
  // The kind decides which questions apply: dates and venue only when the cart holds a package. An unreadable cart
  // still gets its answers checked so the page can show every message at once.
  const answerKind = hasPackage || r.lines.length === 0 ? 'package' : r.lines[0].product.kind;
  let answers: CheckoutAnswers | null;
  if (opts.answers) {
    const a = opts.answers;
    answers = asksDatesAndVenue(answerKind) ? a : { ...a, performanceDates: null, performanceVenue: null };
  } else {
    const v = validateAnswers(rawInput, answerKind, formText(catalogue.checkoutForm));
    answers = v.answers;
    for (const [k, m] of Object.entries(v.errors)) if (m) errors[k] = m;
  }
  if (!answers || Object.keys(errors).length || r.lines.length === 0) {
    throw new CheckoutFieldErrors(Object.keys(errors).length ? errors : { items: 'That product is not available.' }, codes);
  }

  const lines = r.lines;
  const { stripeLines, items, amountTotal } = cartItems(lines, catalogue);
  const included = includedPerformancesOf(catalogue);
  // orders.performances (NOT NULL) for older readers: the first package's count, else 1. Each package's own count
  // is on its order item and its licence.
  const firstPackage = lines.find((l) => l.product.kind === 'package');
  const performances = firstPackage?.performances ?? 1;
  const perusalMusical = lines.find((l) => l.product.kind === 'perusal')?.musical ?? undefined;

  const metadata: Record<string, string> = {
    // `sku` is the first line, so readers that only know one product still find ours; the cart is in item_1..item_n.
    sku: lines[0].product.sku,
    performances: String(performances),
    includedPerformances: String(included),
    orderId: opts.orderId,
    ...encodeCartMetadata(lines),
    ...answersMetadata(answers),
  };

  const site = opts.siteUrl.replace(/\/+$/, '');
  const params = {
    mode: 'payment',
    line_items: stripeLines,
    allow_promotion_codes: true,
    customer_email: answers.email,
    invoice_creation: invoiceCreation(catalogue, opts.orderId),
    metadata: fitMetadata(metadata),
    success_url: `${site}/thank-you?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}${CART_CANCEL_PATH}`,
  };
  return {
    params, items, amountTotal, performances, includedPerformances: included, perusalMusical,
    answers, performanceDetails: combinedDetails(answers), cart: true, lines,
  };
}
