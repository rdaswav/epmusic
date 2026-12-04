// Invoice and receipt PDF (C-23): the bank-transfer invoice and the receipt for a paid order, in the same look as the
// Performing Rights Licence (licence-pdf.ts): teal header with the EPmusic wordmark, deep-teal title band, mint field
// panels, the built-in Times and Helvetica (pdf-lib cannot embed the site's variable fonts), nothing fetched, Workers-safe.
//
// Content is what the Stripe invoice carries today (checkout.ts, invoice-request.ts): the school, the contact, the
// existing licence number, the dates and venue, the ABN, the lines at catalogue prices, the total, the GST wording and,
// for a bank-transfer invoice, the bank details and the due date. Nothing is invented: amounts come from the caller
// (catalogue prices and what Stripe took), this file only lays them out. Output depends only on the input, so the same
// input always gives the same bytes. Labels are in INVOICE_PDF_TEXT (new wording, needing the client's approval).
import { PDFDocument, StandardFonts, type PDFFont, type PDFPage } from 'pdf-lib';
import {
  BOTTOM, C, drawWordmark, formatLicenceDate, limitField, MARGIN, PAGE_H, PAGE_W, winAnsiSafe, wrapText,
  type DrawnText,
} from './licence-pdf.ts';

/** Labels printed on the document. NEW WORDING NEEDING CLIENT APPROVAL (DECISIONS.md [C-23], golden/allowlist.json). */
export const INVOICE_PDF_TEXT = {
  invoice: 'INVOICE',
  taxInvoice: 'TAX INVOICE',
  receipt: 'RECEIPT',
  number: 'INVOICE NUMBER:',
  issued: 'DATE OF ISSUE:',
  due: 'DATE DUE:',
  paid: 'DATE PAID:',
  billedTo: 'BILLED TO:',
  contact: 'ATTENTION:',
  method: 'PAYMENT METHOD:',
  description: 'DESCRIPTION',
  quantity: 'QTY',
  unitPrice: 'UNIT PRICE',
  amount: 'AMOUNT',
  total: 'TOTAL',
  amountPaid: 'AMOUNT PAID',
  amountDue: 'AMOUNT DUE',
  howToPay: 'HOW TO PAY:',
  // Elisa asked how she will know who has paid (2026-12-04): the invoice number is the payment reference.
  payReference: 'Please use {number} as your payment reference.',
  issuedBy: 'ISSUED BY:',
  email: 'Email address:',
  website: 'Website:',
  abn: 'ABN',
  page: 'Page',
  of: 'of',
  // The owner's words (2026-12-04), centred near the bottom of the white area of the last page (Elisa: make it more noticeable).
  thanks: 'Thank you for choosing EPMusic!',
} as const;

export const INVOICE_WEBSITE = 'www.epmusic.com.au';
export const MAX_INVOICE_PAGES = 6;
/** Bounds on the free text from settings, so the worst case always fits in MAX_INVOICE_PAGES. */
const MAX_NOTES = 6;
const MAX_BANK_LINES = 12;
/** Longest text (characters) printed for one description or field. */
const MAX_LINE_CHARS = 300;

export interface InvoiceLine { description: string; quantity: number; unitCents: number }
export interface InvoiceAdjustment { label: string; cents: number }

export interface InvoicePdfInput {
  /** 'invoice': payment is due (bank transfer). 'receipt': the order is paid. */
  kind: 'invoice' | 'receipt';
  /** The Stripe invoice number when there is one, else the order reference. */
  number: string;
  /** ISO-8601; also the PDF's creation and modification date. */
  issuedAt: string;
  dueAt?: string | null;
  paidAt?: string | null;
  /** ISO 4217 code, as the catalogue holds it (lower or upper case). Default AUD. */
  currency?: string;
  school: string;
  contactName?: string | null;
  lines: readonly InvoiceLine[];
  /** Discounts and credits as negative amounts, printed under the lines (so the total reconciles with what was charged). */
  adjustments?: readonly InvoiceAdjustment[];
  /** Printed under the total, e.g. the existing "No GST has been charged." wording. */
  notes?: readonly string[];
  /** Title becomes TAX INVOICE for an invoice when the business is GST registered. */
  gstRegistered?: boolean;
  /** Extra rows in the field panels: the licence number, the dates and venue, as the Stripe invoice's custom fields. */
  details?: readonly { label: string; value: string }[];
  /** Receipt: "Card" or "Bank transfer". */
  paymentMethod?: string | null;
  /** Invoice: the bank details, one line per line (settings business.bankDetails). */
  bankDetails?: string | null;
  business: { legalName: string; abn?: string };
  contact?: { email?: string | null; website?: string | null };
}

export interface InvoiceLayout { pages: number; texts: DrawnText[]; totalCents: number }

// ---- geometry (shares the licence's page, margins and palette)
const FOOTER_Y = 30;
/** The thank-you line sits this far above the footer text; content on the last page stays clear of it. */
const THANKS_Y = FOOTER_Y + 50;
const THANKS_SIZE = 18;
const TEXT_W = PAGE_W - MARGIN * 2;
const PAD = 12;
const LABEL_W = 150;
const VALUE_X = MARGIN + PAD + LABEL_W;
const VALUE_W = MARGIN + TEXT_W - PAD - VALUE_X;
const LEAD = 14;
const HEAD_H = 56;
const TITLE_H = 50;
const SLIM_H = 34;
// table columns: the right edges of the three number columns, and the description's width
const AMOUNT_R = MARGIN + TEXT_W - PAD;
const UNIT_R = AMOUNT_R - 92;
const QTY_R = UNIT_R - 78;
const DESC_W = QTY_R - 34 - (MARGIN + PAD);

/** "$1,234.50" (AUD and unknown currencies) or "USD 1,234.50"; negatives as "-$10.00". Whole cents only. */
export function formatMoney(cents: number, currency = 'aud'): string {
  const n = Math.round(cents);
  const abs = Math.abs(n);
  const body = `${Math.floor(abs / 100).toLocaleString('en-AU')}.${String(abs % 100).padStart(2, '0')}`;
  const code = currency.trim().toUpperCase();
  const text = code === 'AUD' || !/^[A-Z]{3}$/.test(code) ? `$${body}` : `${code} ${body}`;
  return n < 0 ? `-${text}` : text;
}

/** The total the document prints: the lines plus the adjustments. The caller makes this equal what was charged. */
export function invoiceTotalCents(input: Pick<InvoicePdfInput, 'lines' | 'adjustments'>): number {
  const lines = input.lines.reduce((n, l) => n + Math.round(l.quantity) * Math.round(l.unitCents), 0);
  return lines + (input.adjustments ?? []).reduce((n, a) => n + Math.round(a.cents), 0);
}

const isoOrNull = (v: string | null | undefined) => (v && !Number.isNaN(new Date(v).getTime()) ? v : null);

export async function renderInvoicePdf(input: InvoicePdfInput): Promise<Uint8Array> {
  return (await renderInvoicePdfWithLayout(input)).bytes;
}

export async function renderInvoicePdfWithLayout(input: InvoicePdfInput): Promise<{ bytes: Uint8Array; layout: InvoiceLayout }> {
  const T = INVOICE_PDF_TEXT;
  const issuedAt = new Date(input.issuedAt);
  const stamp = Number.isNaN(issuedAt.getTime()) ? new Date(0) : issuedAt;
  const currency = input.currency ?? 'aud';
  const total = invoiceTotalCents(input);
  const title = input.kind === 'receipt' ? T.receipt : input.gstRegistered ? T.taxInvoice : T.invoice;

  const doc = await PDFDocument.create({ updateMetadata: false });
  doc.setTitle(`${title.charAt(0)}${title.slice(1).toLowerCase()} ${input.number}`);
  doc.setProducer('EPmusic');
  doc.setCreator('EPmusic');
  doc.setCreationDate(stamp);
  doc.setModificationDate(stamp);

  const sans = await doc.embedFont(StandardFonts.Helvetica);
  const sansBold = await doc.embedFont(StandardFonts.HelveticaBold);
  const sansItalic = await doc.embedFont(StandardFonts.HelveticaOblique);
  const serifBold = await doc.embedFont(StandardFonts.TimesRomanBold);
  const safe = (t: string, f: PDFFont = sans) => winAnsiSafe(t, f);

  const pages: PDFPage[] = [];
  const texts: DrawnText[] = [];
  let page!: PDFPage;
  let y = 0;

  const put = (t: string, x: number, baseline: number, size: number, font: PDFFont, color = C.ink) => {
    if (!t) return;
    page.drawText(t, { x, y: baseline, size, font, color });
    texts.push({ page: pages.length, text: t, x, y: baseline, width: font.widthOfTextAtSize(t, size), size });
  };
  const putRight = (t: string, right: number, baseline: number, size: number, font: PDFFont, color = C.ink) =>
    put(t, right - font.widthOfTextAtSize(t, size), baseline, size, font, color);

  const newPage = () => {
    page = doc.addPage([PAGE_W, PAGE_H]);
    pages.push(page);
    if (pages.length === 1) {
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H, width: PAGE_W, height: HEAD_H, color: C.header });
      texts.push({ page: pages.length, ...drawWordmark(page, sansBold, MARGIN, PAGE_H - 13, 30, 19) });
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H - TITLE_H, width: PAGE_W, height: TITLE_H, color: C.band });
      page.drawRectangle({ x: 0, y: PAGE_H - HEAD_H - TITLE_H - 3, width: PAGE_W, height: 3, color: C.mint });
      put(safe(title, serifBold), MARGIN, PAGE_H - HEAD_H - TITLE_H / 2 - 8, 23, serifBold, C.white);
      y = PAGE_H - HEAD_H - TITLE_H - 3 - 20;
    } else {
      page.drawRectangle({ x: 0, y: PAGE_H - SLIM_H, width: PAGE_W, height: SLIM_H, color: C.header });
      texts.push({ page: pages.length, ...drawWordmark(page, sansBold, MARGIN, PAGE_H - 6, 22, 13) });
      const t = safe(title, serifBold);
      put(t, PAGE_W - MARGIN - serifBold.widthOfTextAtSize(t, 12), PAGE_H - SLIM_H / 2 - 4, 12, serifBold, C.white);
      y = PAGE_H - SLIM_H - 24;
    }
  };
  const ensure = (h: number) => { if (y - h < BOTTOM && pages.length < MAX_INVOICE_PAGES) newPage(); };
  newPage();

  // ---- field panels, as on the licence: a mint row per field, label left, value right
  const field = (label: string, value: string) => {
    const lines = wrapText(safe(limitField(value)), sans, 11, VALUE_W);
    const h = Math.max(lines.length, 1) * LEAD + 14;
    ensure(h);
    page.drawRectangle({ x: MARGIN, y: y - h, width: TEXT_W, height: h, color: C.surface });
    page.drawLine({ start: { x: MARGIN, y: y - h }, end: { x: MARGIN + TEXT_W, y: y - h }, thickness: 0.75, color: C.line });
    const first = y - 7 - 11;
    put(safe(label, sansBold), MARGIN + PAD, first, 8.5, sansBold, C.label);
    lines.forEach((l, i) => put(l, VALUE_X, first - i * LEAD, 11, sans));
    y -= h;
  };

  field(T.number, input.number);
  field(T.issued, formatLicenceDate(input.issuedAt));
  if (input.kind === 'invoice') {
    const due = isoOrNull(input.dueAt);
    if (due) field(T.due, formatLicenceDate(due));
  } else {
    const paid = isoOrNull(input.paidAt);
    if (paid) field(T.paid, formatLicenceDate(paid));
    if (input.paymentMethod?.trim()) field(T.method, input.paymentMethod.trim());
  }
  field(T.billedTo, input.school);
  if (input.contactName?.trim()) field(T.contact, input.contactName.trim());
  for (const d of input.details ?? []) if (d.value?.trim()) field(safe(d.label).toUpperCase().replace(/:?$/, ':'), d.value);

  // ---- the lines
  y -= 22;
  const drawTableHead = () => {
    ensure(34);
    page.drawRectangle({ x: MARGIN, y: y - 22, width: TEXT_W, height: 22, color: C.band });
    const base = y - 15;
    put(T.description, MARGIN + PAD, base, 8.5, sansBold, C.white);
    putRight(T.quantity, QTY_R, base, 8.5, sansBold, C.white);
    putRight(T.unitPrice, UNIT_R, base, 8.5, sansBold, C.white);
    putRight(T.amount, AMOUNT_R, base, 8.5, sansBold, C.white);
    y -= 22;
  };
  drawTableHead();
  const row = (desc: string, qty: string, unit: string, amount: string, opts: { italic?: boolean } = {}) => {
    const lines = wrapText(safe(limitField(desc).slice(0, MAX_LINE_CHARS)), opts.italic ? sansItalic : sans, 10.5, DESC_W);
    const h = lines.length * 13 + 12;
    if (y - h < BOTTOM && pages.length < MAX_INVOICE_PAGES) { newPage(); drawTableHead(); }
    const first = y - 6 - 10.5;
    lines.forEach((l, i) => put(l, MARGIN + PAD, first - i * 13, 10.5, opts.italic ? sansItalic : sans));
    if (qty) putRight(qty, QTY_R, first, 10.5, sans);
    if (unit) putRight(unit, UNIT_R, first, 10.5, sans);
    putRight(amount, AMOUNT_R, first, 10.5, sans);
    y -= h;
    page.drawLine({ start: { x: MARGIN, y }, end: { x: MARGIN + TEXT_W, y }, thickness: 0.75, color: C.line });
  };
  for (const l of input.lines) {
    const q = Math.round(l.quantity);
    row(l.description, String(q), formatMoney(l.unitCents, currency), formatMoney(q * Math.round(l.unitCents), currency));
  }
  for (const a of input.adjustments ?? []) row(a.label, '', '', formatMoney(a.cents, currency), { italic: true });

  // ---- total and notes
  ensure(48);
  y -= 6;
  page.drawRectangle({ x: MARGIN, y: y - 30, width: TEXT_W, height: 30, color: C.surface });
  const totalLabel = input.kind === 'receipt' ? T.amountPaid : input.dueAt ? T.amountDue : T.total;
  put(safe(totalLabel, sansBold), MARGIN + PAD, y - 19, 9, sansBold, C.label);
  putRight(formatMoney(total, currency), AMOUNT_R, y - 20, 14, serifBold, C.accent);
  y -= 30;
  for (const note of (input.notes ?? []).slice(0, MAX_NOTES)) {
    for (const l of wrapText(safe(limitField(note), sansItalic), sansItalic, 9.5, TEXT_W)) { ensure(14); y -= 14; put(l, MARGIN, y, 9.5, sansItalic, C.muted); }
  }

  // ---- how to pay (a bank-transfer invoice)
  const bank = (input.bankDetails ?? '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, MAX_BANK_LINES);
  if (input.kind === 'invoice' && bank.length) {
    y -= 22;
    ensure(30 + bank.length * LEAD);
    put(safe(T.howToPay, sansBold), MARGIN, y, 8.5, sansBold, C.label);
    for (const line of bank) {
      for (const l of wrapText(safe(limitField(line)), sans, 10.5, TEXT_W - 10)) { ensure(LEAD); y -= LEAD; put(l, MARGIN, y, 10.5, sans); }
    }
    ensure(LEAD + 6);
    y -= LEAD + 6;
    put(safe(T.payReference.replace('{number}', input.number), sansBold), MARGIN, y, 10.5, sansBold);
  }

  // ---- issued by, as on the licence
  y -= 26;
  const email = (input.contact?.email ?? '').trim();
  const website = (input.contact?.website ?? INVOICE_WEBSITE).trim();
  const abn = input.business.abn?.trim();
  ensure(4 * LEAD + 14 + (THANKS_Y + THANKS_SIZE + 8 - BOTTOM));
  y -= 13;
  put(safe(T.issuedBy, sansBold), MARGIN, y, 8.5, sansBold, C.label);
  put(safe(input.business.legalName, serifBold), MARGIN + sansBold.widthOfTextAtSize(T.issuedBy, 8.5) + 8, y - 1.5, 14, serifBold, C.accent);
  const contactLine = (label: string, value: string) => {
    y -= LEAD;
    put(safe(label), MARGIN, y, 10, sans, C.muted);
    put(safe(value), MARGIN + sans.widthOfTextAtSize(label, 10) + 5, y, 10, sans);
  };
  if (email) contactLine(T.email, email);
  if (website) contactLine(T.website, website);
  if (abn) { y -= LEAD; put(safe(`${T.abn} ${abn}`), MARGIN, y, 10, sans, C.muted); }

  // ---- footers
  const count = pages.length;
  for (const [i, p] of pages.entries()) {
    p.drawLine({ start: { x: MARGIN, y: FOOTER_Y + 14 }, end: { x: MARGIN + TEXT_W, y: FOOTER_Y + 14 }, thickness: 0.75, color: C.line });
    const t = safe(`${input.number}   ${T.page} ${i + 1} ${T.of} ${count}`);
    p.drawText(t, { x: MARGIN, y: FOOTER_Y, size: 9, font: sans, color: C.muted });
    texts.push({ page: i + 1, text: t, x: MARGIN, y: FOOTER_Y, width: sans.widthOfTextAtSize(t, 9), size: 9 });
    if (i === count - 1) {
      const thanks = safe(T.thanks, serifBold);
      const w = serifBold.widthOfTextAtSize(thanks, THANKS_SIZE);
      const x = (PAGE_W - w) / 2;
      p.drawText(thanks, { x, y: THANKS_Y, size: THANKS_SIZE, font: serifBold, color: C.accent });
      texts.push({ page: i + 1, text: thanks, x, y: THANKS_Y, width: w, size: THANKS_SIZE });
    }
  }

  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, layout: { pages: count, texts, totalCents: total } };
}
