// C-23: the receipt attached to the buyer email: built from the stored order and the catalogue.
import { resolve } from 'node:path';
import { PDFDocument } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import type { OrderRow } from '../../src/lib/db';
import { buildReceiptInput, receiptNumber, renderReceipt, RECEIPT_TEXT } from '../../src/lib/receipt';

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const pkg = Object.values(catalogue.products).find((p) => p.kind === 'package')!;
const order = (over: Partial<OrderRow> = {}): OrderRow => ({
  id: 'abcd1234-ef56-7890-abcd-ef1234567890', school_name: 'St Test Primary', contact_name: 'Pat Smith', customer_email: 'pat@school.test',
  amount_total: pkg.unitAmount, stripe_payment_intent_id: 'pi_1', performance_dates: '3 June', performance_venue: 'The hall',
  performance_details: null, ...over,
} as OrderRow);
const src = (o: OrderRow, extra: object = {}) => ({
  order: o, catalogue, items: [{ sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }], licenceNumbers: ['EP-2026-0001'],
  now: new Date('2026-03-02T00:00:00.000Z'), ...extra,
});

describe('receipt', () => {
  it('uses the Stripe invoice number when there is one, else a short reference from the order id', () => {
    expect(receiptNumber({ id: 'abcd1234-ef56' }, 'INV-77')).toBe('INV-77');
    expect(receiptNumber({ id: 'abcd1234-ef56' }, ' ')).toBe('EP-ABCD1234');
    expect(receiptNumber({ id: 'abcd1234-ef56' })).toBe('EP-ABCD1234');
  });

  it('card payment: catalogue price, the licence number, dates and venue, no discount line', () => {
    const r = buildReceiptInput(src(order()));
    expect(r).toMatchObject({ kind: 'receipt', school: 'St Test Primary', contactName: 'Pat Smith', paymentMethod: RECEIPT_TEXT.card });
    expect(r.lines).toEqual([{ description: pkg.name, quantity: 1, unitCents: pkg.unitAmount }]);
    expect(r.adjustments).toEqual([]);
    expect(r.details).toEqual([
      { label: 'Licence number', value: 'EP-2026-0001' }, { label: 'Dates and venue', value: '3 June, The hall' },
    ]);
  });

  it('no payment intent means a bank transfer; several licences are listed together', () => {
    const r = buildReceiptInput(src(order({ stripe_payment_intent_id: null }), { licenceNumbers: ['EP-2026-0001', 'EP-2026-0002'] }));
    expect(r.paymentMethod).toBe(RECEIPT_TEXT.bank);
    expect(r.details![0]).toEqual({ label: 'Licence numbers', value: 'EP-2026-0001, EP-2026-0002' });
  });

  it('a lower amount charged than the catalogue total shows as a credit, so the receipt adds up to what was paid', () => {
    const r = buildReceiptInput(src(order({ amount_total: pkg.unitAmount - 2000 })));
    expect(r.adjustments).toEqual([{ label: RECEIPT_TEXT.discount, cents: -2000 }]);
  });

  it('an order made before dates and venue were separate falls back to the combined text', () => {
    const r = buildReceiptInput(src(order({ performance_dates: null, performance_venue: null, performance_details: 'Dates: 3 June' })));
    expect(r.details!.at(-1)).toEqual({ label: 'Dates and venue', value: 'Dates: 3 June' });
  });

  it('renders a readable one-page PDF with a safe file name', async () => {
    const { filename, bytes } = await renderReceipt(src(order()));
    expect(filename).toBe('EPmusic-receipt-EP-ABCD1234.pdf');
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
    expect(new TextDecoder('latin1').decode(bytes.slice(0, 5))).toBe('%PDF-');
  });
});
