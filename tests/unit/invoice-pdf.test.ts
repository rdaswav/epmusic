// C-23: the invoice and receipt PDF. Layout is checked through the renderer's own report of where each piece of text
// was drawn (as licence-pdf.test.ts does); the bytes are checked for determinism and for being a readable PDF.
import { readFileSync } from 'node:fs';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  formatMoney, INVOICE_PDF_TEXT, invoiceTotalCents, MAX_INVOICE_PAGES, renderInvoicePdf, renderInvoicePdfWithLayout,
  type InvoicePdfInput,
} from '../../src/lib/invoice-pdf';
import { BOTTOM, MARGIN, PAGE_W } from '../../src/lib/licence-pdf';

const base: InvoicePdfInput = {
  kind: 'invoice', number: 'INV-0001', issuedAt: '2026-03-02T00:00:00.000Z', dueAt: '2026-03-16T00:00:00.000Z', currency: 'aud',
  school: 'Sample Primary School', contactName: 'Sample Contact',
  lines: [{ description: 'The Prize - Musical Package', quantity: 1, unitCents: 25000 }],
  notes: ['No GST has been charged.'], bankDetails: 'BSB: 000-000\nAccount number: 00000000',
  details: [{ label: 'Dates and venue', value: '14 and 15 August 2026, the school hall' }],
  business: { legalName: 'EPmusic', abn: '12 345 678 901' }, contact: { email: 'hello@example.test' },
};
const textsOf = async (input: InvoicePdfInput) => (await renderInvoicePdfWithLayout(input)).layout.texts.map((t) => t.text);

describe('formatMoney and invoiceTotalCents', () => {
  it('prints whole cents with thousands separators; negatives and other currencies', () => {
    expect(formatMoney(25000)).toBe('$250.00');
    expect(formatMoney(123456)).toBe('$1,234.56');
    expect(formatMoney(5)).toBe('$0.05');
    expect(formatMoney(-2000)).toBe('-$20.00');
    expect(formatMoney(1000, 'usd')).toBe('USD 10.00');
    expect(formatMoney(1000, 'AUD')).toBe('$10.00');
    expect(formatMoney(1000, 'x')).toBe('$10.00');
  });
  it('totals lines times quantity plus adjustments', () => {
    expect(invoiceTotalCents({ lines: [{ description: 'a', quantity: 2, unitCents: 3500 }, { description: 'b', quantity: 1, unitCents: 25000 }], adjustments: [{ label: 'c', cents: -2000 }] })).toBe(30000);
    expect(invoiceTotalCents({ lines: [] })).toBe(0);
  });
});

describe('the invoice', () => {
  it('is a readable one-page PDF with the licence look, the details, the lines, the total, bank details and the issuer', async () => {
    const { bytes, layout } = await renderInvoicePdfWithLayout(base);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBe(1);
    expect(pdf.getTitle()).toBe('Invoice INV-0001');
    const t = layout.texts.map((x) => x.text);
    for (const s of ['EPmusic', 'INVOICE', 'INVOICE NUMBER:', 'INV-0001', '2 March 2026', 'DATE DUE:', '16 March 2026', 'BILLED TO:', 'Sample Primary School', 'ATTENTION:', 'Sample Contact',
      'DATES AND VENUE:', '14 and 15 August 2026, the school hall', 'The Prize - Musical Package', '$250.00', 'AMOUNT DUE', 'No GST has been charged.', 'HOW TO PAY:',
      'BSB: 000-000', 'Account number: 00000000', 'ISSUED BY:', 'hello@example.test', 'www.epmusic.com.au', 'ABN 12 345 678 901', 'INV-0001 Page 1 of 1', 'Thank you for choosing EPMusic!']) {
      expect(t, s).toContain(s);
    }
    expect(layout.totalCents).toBe(25000);
    expect(t).not.toContain(INVOICE_PDF_TEXT.paid);
  });
  it('prints the thank-you line once, in the footer of the last page, for an invoice and a receipt', async () => {
    const many = Array.from({ length: 16 }, (_, i) => ({ description: `A long line of text that wraps onto more than one line in the table number ${i} `.repeat(3), quantity: 1, unitCents: 100 }));
    for (const input of [base, { ...base, kind: 'receipt' as const, paidAt: base.issuedAt }, { ...base, lines: many }]) {
      const { layout } = await renderInvoicePdfWithLayout(input);
      const thanks = layout.texts.filter((x) => x.text === 'Thank you for choosing EPMusic!');
      expect(thanks).toHaveLength(1);
      expect(thanks[0]!.page).toBe(layout.pages);
      // Centred on the page, large, and above the footer line (which sits at y = 44).
      expect(thanks[0]!.x + thanks[0]!.width / 2).toBeCloseTo(PAGE_W / 2, 0);
      expect(thanks[0]!.size).toBeGreaterThanOrEqual(16);
      expect(thanks[0]!.y).toBeGreaterThan(44);
      // Nothing else on that page is drawn through it.
      for (const o of layout.texts.filter((x) => x.page === layout.pages && x !== thanks[0] && !/ Page \d+ of \d+$/.test(x.text))) {
        expect(o.y > thanks[0]!.y + thanks[0]!.size || o.y + o.size < thanks[0]!.y, o.text.slice(0, 30)).toBe(true);
      }
    }
  });
  it('an invoice tells the school to use the invoice number as the payment reference; a receipt does not', async () => {
    const inv = await textsOf({ ...base, number: 'INV-0042', bankDetails: 'BSB 000-000\nAccount 12345678' });
    expect(inv).toContain('Please use INV-0042 as your payment reference.');
    expect(await textsOf({ ...base, kind: 'receipt', paidAt: base.issuedAt, bankDetails: 'BSB 000-000' })).not.toContain('payment reference');
  });
  it('is a TAX INVOICE when the business is GST registered, and not otherwise', async () => {
    expect(await textsOf({ ...base, gstRegistered: true })).toContain('TAX INVOICE');
    expect(await textsOf(base)).not.toContain('TAX INVOICE');
  });
  it('omits the due date and the bank block when there are none, and says TOTAL when nothing is due by a date', async () => {
    const t = await textsOf({ ...base, dueAt: null, bankDetails: null });
    expect(t).not.toContain('DATE DUE:');
    expect(t).not.toContain('HOW TO PAY:');
    expect(t).toContain('TOTAL');
  });
});

describe('the receipt', () => {
  const receipt: InvoicePdfInput = { ...base, kind: 'receipt', dueAt: null, paidAt: '2026-03-03T00:00:00.000Z', paymentMethod: 'Card', bankDetails: 'BSB: 000-000', adjustments: [{ label: 'Promotion code credit', cents: -2000 }] };
  it('says RECEIPT, the date paid and the method, never the bank details, and reconciles the total', async () => {
    const { layout } = await renderInvoicePdfWithLayout(receipt);
    const t = layout.texts.map((x) => x.text);
    expect(t).toContain('RECEIPT');
    expect(t).toContain('DATE PAID:');
    expect(t).toContain('3 March 2026');
    expect(t).toContain('PAYMENT METHOD:');
    expect(t).toContain('Card');
    expect(t).toContain('AMOUNT PAID');
    expect(t).toContain('$230.00');
    expect(t).toContain('-$20.00');
    expect(t).not.toContain('HOW TO PAY:');
    expect(t).not.toContain('DATE DUE:');
    expect(layout.totalCents).toBe(23000);
  });
});

describe('robustness', () => {
  it('gives the same bytes for the same input and a fixed creation date', async () => {
    const a = await renderInvoicePdf(base);
    const b = await renderInvoicePdf(base);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
  });
  it('survives characters the built-in fonts cannot print, and an unreadable date', async () => {
    const t = await textsOf({ ...base, school: 'Mädchen School 🎭 “Quoted” — St. Mary’s', issuedAt: 'not a date', dueAt: 'nope' });
    expect(t.join(' ')).toContain('School');
    expect(t).not.toContain('DATE DUE:');
  });
  it('keeps every drawn text inside the margins and above the footer line, on every page', async () => {
    const long = 'A very long description with many words so that it must wrap onto several lines of the table '.repeat(4);
    const lines = Array.from({ length: 16 }, (_, i) => ({ description: `${long}${i}`, quantity: i + 1, unitCents: 12345 }));
    const { layout } = await renderInvoicePdfWithLayout({ ...base, school: 'S'.repeat(500), lines, notes: ['n '.repeat(300)], bankDetails: 'b '.repeat(400) });
    expect(layout.pages).toBeGreaterThan(1);
    expect(layout.pages).toBeLessThanOrEqual(MAX_INVOICE_PAGES);
    for (const x of layout.texts) {
      expect(x.x, x.text.slice(0, 30)).toBeGreaterThanOrEqual(MARGIN - 0.01);
      expect(x.x + x.width, x.text.slice(0, 30)).toBeLessThanOrEqual(PAGE_W - MARGIN + 0.01);
    }
    for (const x of layout.texts.filter((t) => !/ Page \d+ of \d+$/.test(t.text) && t.text !== INVOICE_PDF_TEXT.thanks)) expect(x.y, x.text.slice(0, 30)).toBeGreaterThanOrEqual(BOTTOM - 14);
  });
  it('still makes a valid PDF for an absurd order (more lines than any cart allows)', async () => {
    const lines = Array.from({ length: 300 }, (_, i) => ({ description: `Line ${i}`, quantity: 1, unitCents: 100 }));
    const bytes = await renderInvoicePdf({ ...base, lines });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBeLessThanOrEqual(MAX_INVOICE_PAGES);
  });
  it('does not print a blank panel for an empty detail', async () => {
    const t = await textsOf({ ...base, contactName: '  ', details: [{ label: 'Licence number', value: '' }] });
    expect(t).not.toContain('ATTENTION:');
    expect(t).not.toContain('LICENCE NUMBER:');
  });
});

describe('new wording is logged for approval', () => {
  it('every label the PDFs add is in golden/allowlist.json (new wording, or an existing licence label)', () => {
    const allowlist = JSON.parse(readFileSync('golden/allowlist.json', 'utf8')) as { entries: { text: string; reason: string }[] };
    const listed = new Map(allowlist.entries.map((e) => [e.text, e.reason]));
    for (const text of Object.values(INVOICE_PDF_TEXT)) {
      expect(listed.has(text), text).toBe(true);
      expect(listed.get(text), text).toMatch(/NEW WORDING NEEDING CLIENT APPROVAL|C-05|C-15/);
    }
  });
});
