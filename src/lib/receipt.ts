// C-23: the receipt PDF attached to the buyer email of a paid order (card or bank transfer). Built from the order as
// stored and the catalogue, never from request input. Pure apart from the renderer, so the unit tests can run it.
// Wording is NEW WORDING NEEDING CLIENT APPROVAL (golden/allowlist.json; Elisa saw the samples, 2026-12-04).
import type { Catalogue } from './catalogue';
import type { OrderItem, OrderRow } from './db';
import { renderInvoicePdf, type InvoicePdfInput } from './invoice-pdf';
import { CHECKOUT_TEXT } from './checkout';
import { perusalEntry } from './links';

export const RECEIPT_TEXT = {
  card: 'Card',
  bank: 'Bank transfer',
  discount: 'Promotion code credit',
  licenceNumber: 'Licence number',
  licenceNumbers: 'Licence numbers',
  datesAndVenue: 'Dates and venue',
  filename: 'EPmusic-receipt',
} as const;

export interface ReceiptSource {
  order: OrderRow;
  items: readonly OrderItem[];
  catalogue: Catalogue;
  /** Licence numbers issued for the order, in line order. */
  licenceNumbers: readonly string[];
  /** The Stripe invoice number when there is one. */
  invoiceNumber?: string | null;
  now: Date;
}

/** The receipt number: Stripe's invoice number when the order has one, else a short reference from the order id. */
export const receiptNumber = (order: Pick<OrderRow, 'id'>, invoiceNumber?: string | null): string =>
  invoiceNumber?.trim() || `EP-${order.id.replace(/[^0-9a-zA-Z]/g, '').slice(0, 8).toUpperCase()}`;

/** The receipt's content. Prices are the catalogue's; a promotion credit is the gap to what was actually charged. */
export function buildReceiptInput(s: ReceiptSource): InvoicePdfInput {
  const { order, catalogue } = s;
  const lines = s.items.map((i) => {
    const p = catalogue.products[i.sku];
    const title = p && i.musical ? perusalEntry(p, i.musical)?.musicalTitle : null;
    return { description: p?.name ? (title ? `${p.name} - ${title}` : p.name) : i.sku, quantity: Math.max(1, Math.round(i.quantity)), unitCents: Math.round(i.unitAmount) };
  });
  const listed = lines.reduce((n, l) => n + l.quantity * l.unitCents, 0);
  const charged = Number.isInteger(order.amount_total) && order.amount_total >= 0 ? order.amount_total : listed;
  const adjustments = charged < listed ? [{ label: RECEIPT_TEXT.discount, cents: charged - listed }] : [];
  const details: { label: string; value: string }[] = [];
  if (s.licenceNumbers.length) details.push({ label: s.licenceNumbers.length > 1 ? RECEIPT_TEXT.licenceNumbers : RECEIPT_TEXT.licenceNumber, value: s.licenceNumbers.join(', ') });
  const dv = [order.performance_dates, order.performance_venue].map((x) => x?.trim()).filter(Boolean).join(', ') || order.performance_details?.trim();
  if (dv) details.push({ label: RECEIPT_TEXT.datesAndVenue, value: dv });
  const paid = s.now.toISOString();
  return {
    kind: 'receipt',
    number: receiptNumber(order, s.invoiceNumber),
    issuedAt: paid,
    paidAt: paid,
    currency: catalogue.currency,
    school: order.school_name,
    contactName: order.contact_name,
    lines,
    adjustments,
    notes: catalogue.business.gstRegistered ? [] : [CHECKOUT_TEXT.noGstFooter],
    gstRegistered: !!catalogue.business.gstRegistered,
    details,
    paymentMethod: order.stripe_payment_intent_id ? RECEIPT_TEXT.card : RECEIPT_TEXT.bank,
    business: { legalName: catalogue.business.legalName, abn: catalogue.business.abn },
    contact: { email: catalogue.contactEmail },
  };
}

export async function renderReceipt(s: ReceiptSource): Promise<{ filename: string; bytes: Uint8Array }> {
  const input = buildReceiptInput(s);
  return { filename: `${RECEIPT_TEXT.filename}-${input.number.replace(/[^0-9a-zA-Z_-]/g, '')}.pdf`, bytes: await renderInvoicePdf(input) };
}
