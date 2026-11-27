// Pure Checkout Session builder: validated input + catalogue -> Stripe params.
// Every amount, name and currency comes from the catalogue. Request input only
// selects a sku and a count; nothing else in it is ever read.
import type { Catalogue, CatalogueProduct } from './catalogue';
import type { OrderItem } from './db';
import { perusalObjectKey } from './links';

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
}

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
    if (!Number.isInteger(n) || n < 1) throw new CheckoutInputError('Performances must be a whole number of 1 or more.');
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
    if (!MUSICAL_SLUG_RE.test(v)) throw new CheckoutInputError(CHECKOUT_TEXT.musicalUnavailable);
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
  opts: { siteUrl: string; orderId: string },
): BuiltCheckout {
  const input = parseCheckoutInput(rawInput);
  const product = Object.hasOwn(catalogue.products, input.sku) ? catalogue.products[input.sku] : undefined;
  if (!product || !product.available) throw new CheckoutInputError('That product is not available.');

  const cur = catalogue.currency;
  const L = catalogue.licence;
  const max = L.maxPerformances;
  const included = Math.max(1, L.includedPerformances ?? DEFAULT_INCLUDED_PERFORMANCES);
  const licenceSku = Object.values(catalogue.products).find((p) => p.kind === 'licence' && p.available);

  const items: OrderItem[] = [];
  const lines: ReturnType<typeof line>[] = [];
  // C-14: a perusal purchase is for one musical, chosen on the buy page and checked against the catalogue mapping.
  let perusalMusical: string | undefined;
  let perusalTitle: string | undefined;
  if (product.kind === 'perusal') {
    const choices = perusalChoices(product);
    if (choices.length === 0) throw new CheckoutInputError('That product is not available.');
    if (!input.musical) throw new CheckoutInputError(CHECKOUT_TEXT.chooseMusical);
    const chosen = choices.find((e) => e.musical === input.musical);
    if (!chosen) throw new CheckoutInputError(CHECKOUT_TEXT.musicalUnavailable);
    perusalMusical = chosen.musical;
    // The title is the catalogue's, never the request's.
    perusalTitle = chosen.musicalTitle;
  }
  const add = (p: CatalogueProduct, q: number) => {
    lines.push(line(p, q, cur, p.sku === product.sku ? perusalTitle : undefined));
    items.push({ sku: p.sku, quantity: q, unitAmount: p.unitAmount });
  };

  let performances = 1;
  let licenceNumber: string | undefined;

  if (product.kind === 'package') {
    performances = included;
    if (L.performanceCount && input.performances !== undefined) {
      if (input.performances > max) throw new CheckoutInputError(`Performances cannot be more than ${max}.`);
      performances = Math.max(included, input.performances);
    }
    add(product, 1);
    if (performances > included) {
      if (!licenceSku) throw new CheckoutInputError('Extra performances are not available.');
      add(licenceSku, performances - included);
    }
  } else if (product.kind === 'licence') {
    if (L.performanceCount && input.performances !== undefined) {
      if (input.performances > max) throw new CheckoutInputError(`Performances cannot be more than ${max}.`);
      performances = input.performances;
    }
    licenceNumber = input.licenceNumber;
    add(product, performances);
  } else {
    add(product, 1);
  }

  const amountTotal = items.reduce((s, i) => s + i.unitAmount * i.quantity, 0);

  const field = (key: string, label: string, optional: boolean) => ({
    key, label: { type: 'custom', custom: label }, type: 'text', optional,
  });
  const customFields = [field('schoolname', CHECKOUT_TEXT.schoolLabel, false)];
  if (product.kind === 'licence' && !licenceNumber && L.extraLicenceByNumber) {
    customFields.push(field('licencenumber', CHECKOUT_TEXT.licenceNumberLabel, true));
  }
  if (L.datesAndVenue && (product.kind === 'package' || product.kind === 'licence')) {
    customFields.push(field('datesandvenue', CHECKOUT_TEXT.datesAndVenueLabel, true));
  }

  const metadata: Record<string, string> = {
    sku: product.sku,
    performances: String(performances),
    includedPerformances: String(included),
    orderId: opts.orderId,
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
    custom_fields: customFields,
    invoice_creation: { enabled: true, invoice_data: invoiceData },
    metadata,
    // Literal placeholder: Stripe substitutes the session id.
    success_url: `${site}/thank-you?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${site}/product-page/${encodeURIComponent(product.sku)}`,
  };

  return { params, items, amountTotal, performances, includedPerformances: included, perusalMusical };
}
