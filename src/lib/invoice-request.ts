// Invoice-request flow (C-08), pure part: wording defaults, input validation and
// the Stripe parameters. Prices come from the catalogue only (via buildCheckout's
// item rules); request input selects a sku, a count and free text, nothing else.
import type { Catalogue } from './catalogue';
import { buildCheckout, CHECKOUT_TEXT } from './checkout';
import type { OrderItem } from './db';
import { asksDatesAndVenue, combinedDetails, EMAIL_RE, formText, validateAnswers, type CheckoutAnswers } from './checkout-form';

/**
 * New wording (not site copy), needing client approval. Each line can be
 * overridden in Site settings > Invoice request form (optional `invoiceRequest`
 * object); the defaults apply to any field left empty.
 */
export const INVOICE_TEXT = {
  // C-19: bank transfer only (Elisa's phrase for the heading). Card payments are made on the buy page.
  heading: "Request an invoice if you'd like to pay by bank transfer",
  intro: 'Tell us what you need and we will email you an invoice to pay by bank transfer.',
  licenceNote: 'Want more performances after you have bought? Choose the additional licence and enter your licence number.',
  productLabel: 'Product',
  performancesLabel: 'Number of performances',
  schoolLabel: 'School or organisation name',
  contactNameLabel: 'Contact name',
  emailLabel: 'Email',
  licenceNumberLabel: 'Existing licence number (if you have one)',
  datesAndVenueLabel: 'Performance dates and venue',
  messageLabel: 'Message',
  submitLabel: 'Send request',
  successMessage: 'Thank you. We have your request and will email your invoice soon.',
  ackSubject: 'We have your invoice request: {product}',
  ackBody: 'Thank you for your request for {product}. We will check it and email an invoice for {school} soon.',
  ownerSubject: 'Invoice request: {product} for {school}',
} as const;
export type InvoiceTextKey = keyof typeof INVOICE_TEXT;

/** Labels in the owner notification email (new wording, for Elisa only). */
export const INVOICE_OWNER_LABELS = {
  intro: 'A school has asked for an invoice to pay by bank transfer. A draft invoice is ready in Stripe: review it and click "Send invoice". When the money arrives, click "Mark as paid" in Stripe and the licence and links go out.',
  introSent: 'A school has asked for an invoice to pay by bank transfer. It was sent to them automatically. When the money arrives, click "Mark as paid" in Stripe and the licence and links go out.',
  // C-19: shown when business.bankDetails (and, in the second line, the ABN) are empty in Site settings.
  bankMissing: 'The bank details are missing from this invoice. Add them in Site settings > Business details on invoices, or type them into the footer of the draft invoice in Stripe before you send it.',
  abnMissing: 'The ABN is not set in Site settings either.',
  school: 'School', contact: 'Contact name', email: 'Email', product: 'Product', performances: 'Performances',
  licenceNumber: 'Existing licence number', datesAndVenue: 'Dates and venue', payment: 'Payment',
  // C-17: the same questions as the buy page.
  state: 'State or territory', howHeard: 'How they heard about us', performanceDates: 'Performance dates', performanceVenue: 'Performance venue',
  bank: 'Bank transfer', total: 'Invoice total', message: 'Message', order: 'Order',
  invoice: 'Stripe invoice',
} as const;

/** Names of the custom fields on the invoice (Stripe allows 40 characters). The webhook reads the school back by name. */
export const INVOICE_FIELD_NAMES = {
  school: CHECKOUT_TEXT.schoolLabel,
  licenceNumber: 'Existing licence number',
  datesAndVenue: CHECKOUT_TEXT.datesAndVenueLabel,
} as const;

/**
 * C-19: the line before "Request an invoice" on the buy panel (editable as settings.ui.bankTransferInvoiceNote;
 * new wording needing client approval).
 */
export const BANK_TRANSFER_NOTE_DEFAULT = 'Prefer to pay by bank transfer?';

export const DEFAULT_DAYS_UNTIL_DUE = 14;
/** Accepted requests per email or IP per hour. */
export const MAX_REQUESTS_PER_HOUR = 3;
export const ORDER_ID_PREFIX = 'invreq_';

export type InvoiceSettings = Partial<Record<string, string | number | boolean | null>> | undefined;

export function invoiceWording(s: InvoiceSettings, key: InvoiceTextKey): string {
  const v = s?.[key];
  return typeof v === 'string' && v.trim() ? v.trim() : INVOICE_TEXT[key];
}

export function daysUntilDue(s: InvoiceSettings): number {
  const v = s?.daysUntilDue;
  return typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 365 ? v : DEFAULT_DAYS_UNTIL_DUE;
}

/** The bank details to print on invoices (settings business.bankDetails), trimmed; empty when not set yet. */
export const bankDetailsOf = (b: { bankDetails?: string | null } | undefined): string => (b?.bankDetails ?? '').trim();

export const autoSendOf = (s: InvoiceSettings): boolean => s?.autoSend === true;

export class InvoiceInputError extends Error {}

export interface InvoiceRequestInput {
  school: string;
  contactName: string;
  email: string;
  /** Dates and venue as one text (for older readers and the Stripe invoice field); null when neither was given. */
  datesAndVenue: string | null;
  /** C-17: the same answers the buy page collects. Dates and venue are dropped for products they do not apply to (buildCheckout). */
  answers: CheckoutAnswers;
  message: string | null;
}

// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

function str(raw: Record<string, unknown>, key: string, max: number, label: string, required: boolean): string {
  const v = raw[key];
  const t = typeof v === 'string' ? v.replace(CONTROL, '').trim() : '';
  if (required && !t) throw new InvoiceInputError(`Missing ${label}.`);
  if (t.length > max) throw new InvoiceInputError(`${label} is too long.`);
  return t;
}

/** Validates the free-text fields. The product fields go through parseCheckoutInput in buildInvoiceRequest. */
export function parseInvoiceRequest(raw: Record<string, unknown>, catalogue: Catalogue): InvoiceRequestInput {
  const school = str(raw, 'school', 120, 'school or organisation name', true);
  const contactName = str(raw, 'contactName', 120, 'contact name', true);
  const email = str(raw, 'email', 254, 'email', true).toLowerCase();
  if (!EMAIL_RE.test(email)) throw new InvoiceInputError('Email address is not valid.');
  // C-19: every invoice request is a bank-transfer invoice. A `payment` value from an older cached page is ignored.
  // A page cached before C-17 posts one `datesAndVenue` answer (only when settings asked for it): kept as the combined text.
  const legacy = catalogue.licence.datesAndVenue ? str(raw, 'datesAndVenue', 500, 'dates and venue', false) : '';
  const message = str(raw, 'message', 2000, 'message', false);
  // C-17: how they heard about us, and dates and venue as two answers (the buy page's rules and messages).
  const v = validateAnswers({ ...raw, school, contactName, email }, 'package', formText(catalogue.checkoutForm));
  for (const k of ['state', 'howHeard', 'howHeardOther', 'performanceDates', 'performanceVenue']) {
    if (v.errors[k]) throw new InvoiceInputError(v.errors[k] as string);
  }
  const answers = v.answers as CheckoutAnswers;
  const details = combinedDetails(answers) ?? (legacy || null);
  return { school, contactName, email, datesAndVenue: details, answers, message: message || null };
}

export interface BuiltInvoiceRequest {
  items: OrderItem[];
  amountTotal: number;
  performances: number;
  productName: string;
  productSku: string;
  /** Licence sku only. */
  existingLicenceNumber: string | null;
  /** Invoice-item params, one per catalogue line (no customer/invoice yet). */
  itemParams: InvoiceItemParams[];
  /** Draft invoice params without `customer`. */
  invoiceParams: Record<string, unknown>;
  input: InvoiceRequestInput;
  /** C-20 carts: each product, for the owner email (performances for a package, the musical for a perusal script). */
  lines?: { name: string; performances: number | null; perusalMusical: string | null }[];
  /** The perusal musical to store on the order (the first perusal line of a cart). */
  perusalMusical?: string | null;
}

/**
 * One invoice item (Stripe `POST /v1/invoiceitems`). NOT `price_data.product_data`: that shape is for Checkout
 * line items, and an invoice item's `price_data` only takes an existing `product` id, so Stripe refuses it
 * ("Received unknown parameter: price_data[product_data]"). An item with a currency, quantity, unit amount and
 * description needs no Product object, and the description is what the invoice prints.
 */
export interface InvoiceItemParams { currency: string; quantity: number; unit_amount_decimal: string; description: string }

type CheckoutLine = { quantity: number; price_data: Record<string, any> };

/** A Checkout line's name and optional description, as one invoice item. */
function invoiceItemOf(l: CheckoutLine): InvoiceItemParams {
  const pd = l.price_data;
  const name = String(pd.product_data?.name ?? '');
  const detail = pd.product_data?.description ? String(pd.product_data.description) : '';
  return { currency: String(pd.currency), quantity: l.quantity, unit_amount_decimal: String(pd.unit_amount), description: detail ? `${name} (${detail})` : name };
}

const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);

export function buildInvoiceRequest(
  raw: Record<string, unknown>, catalogue: Catalogue, opts: { orderId: string },
): BuiltInvoiceRequest {
  const input = parseInvoiceRequest(raw, catalogue);
  // Same catalogue lookup, availability, performance range and licence-number rules as checkout.
  const built = buildCheckout(raw, catalogue, { siteUrl: 'https://invoice.invalid', orderId: opts.orderId, answers: input.answers });
  const md = built.params.metadata as Record<string, string>;
  const product = catalogue.products[md.sku];
  const cur = catalogue.currency;
  // Dates and venue only apply to packages and licences: buildCheckout dropped them for other products.
  // C-20: for a cart, when any line is a package.
  const asksDates = built.cart ? (built.lines ?? []).some((l) => asksDatesAndVenue(l.product.kind)) : asksDatesAndVenue(product.kind);
  input.answers = built.answers;
  input.datesAndVenue = asksDates ? built.performanceDetails ?? input.datesAndVenue : null;

  // C-20: a cart's invoice has the same lines as its Checkout Session would (one per product, one extra-performance
  // line per package, each described), all at catalogue prices.
  const itemParams: InvoiceItemParams[] = built.cart
    ? (built.params.line_items as CheckoutLine[]).map(invoiceItemOf)
    : built.items.map((i) => {
      const p = catalogue.products[i.sku];
      return { currency: cur, quantity: i.quantity, unit_amount_decimal: String(p.unitAmount), description: p.name };
    });
  const lines = built.cart
    ? (built.lines ?? []).map((l) => ({ name: l.product.name, performances: l.performances, perusalMusical: l.musicalTitle }))
    : undefined;

  const b = catalogue.business;
  const existingLicenceNumber = md.licenceNumber ?? null;
  const metadata: Record<string, string> = { ...md, source: 'invoice-request', payment: 'bank' };
  if (input.datesAndVenue) metadata.datesAndVenue = cut(input.datesAndVenue, 500);

  const fields: { name: string; value: string }[] = [{ name: INVOICE_FIELD_NAMES.school, value: cut(input.school, 140) }];
  if (existingLicenceNumber) fields.push({ name: INVOICE_FIELD_NAMES.licenceNumber, value: existingLicenceNumber });
  if (input.datesAndVenue) fields.push({ name: INVOICE_FIELD_NAMES.datesAndVenue, value: cut(input.datesAndVenue, 140) });
  if (b.abn) fields.push({ name: CHECKOUT_TEXT.abnLabel, value: cut(b.abn, 140) });

  // GST wording as in C-02; the bank details (always a bank-transfer invoice) when the owner has set them.
  // Until she does the invoice is still made, with no bank details (the owner email says so).
  const footer: string[] = [];
  if (!b.gstRegistered) footer.push(CHECKOUT_TEXT.noGstFooter);
  const bank = bankDetailsOf(b);
  if (bank) footer.push(bank);

  const invoiceParams: Record<string, unknown> = {
    collection_method: 'send_invoice',
    days_until_due: daysUntilDue(catalogue.invoiceRequest),
    auto_advance: false,
    currency: cur,
    pending_invoice_items_behavior: 'exclude',
    metadata,
    custom_fields: fields,
    // C-19: no `payment_settings.payment_method_types`. It used to be ['card'], which put a "pay by card" button on
    // the invoice. Stripe has no bank-transfer type for AUD invoices and cannot be told "no online payment", so we
    // leave it unset and Stripe follows the account's invoice defaults (DECISIONS.md [C-19]).
  };
  if (b.gstRegistered) invoiceParams.description = CHECKOUT_TEXT.taxInvoiceDescription;
  if (footer.length) invoiceParams.footer = footer.join('\n');

  return {
    items: built.items, amountTotal: built.amountTotal, performances: built.performances,
    productName: lines ? lines.map((l) => l.name).join(', ') : product.name, productSku: product.sku, existingLicenceNumber,
    itemParams, invoiceParams, input, lines,
    perusalMusical: built.perusalMusical ?? null,
  };
}

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
