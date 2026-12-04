// Writes the sample invoice and receipt PDFs for client review (H2-06, C-23):
//   samples/invoice-bank-transfer.pdf  (a bank-transfer invoice: due date and bank details)
//   samples/receipt-card.pdf           (a receipt for a card payment, with the licence number)
//   samples/receipt-cart.pdf           (a receipt for a cart with several lines and a discount)
// Uses the real renderer and the current business settings in content/, with made-up order data.
// Run: pnpm samples:invoice (Node 22+ imports the TypeScript renderer directly.)
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue } from './build-catalogue.mjs';
import { renderInvoicePdf } from '../src/lib/invoice-pdf.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cat = buildCatalogue(root);
const products = Object.values(cat.products);
const prize = products.find((p) => p.kind === 'package' && p.musical === 'the-prize');
const extra = products.find((p) => p.kind === 'licence');
const choreo = products.find((p) => p.kind === 'choreography');
if (!prize || !extra || !choreo) throw new Error('The Prize package, the additional licence or a choreography video is missing from content/products');

const b = cat.business;
const days = Number.isInteger(cat.invoiceRequest?.daysUntilDue) ? cat.invoiceRequest.daysUntilDue : 14;
const issued = new Date('2026-03-02T00:00:00.000Z');
const due = new Date(issued.getTime() + days * 86_400_000);
const common = {
  currency: cat.currency,
  school: 'Sample Primary School',
  contactName: 'Sample Contact',
  gstRegistered: !!b.gstRegistered,
  notes: b.gstRegistered ? [] : ['No GST has been charged.'],
  business: { legalName: b.legalName, abn: b.abn },
  contact: { email: cat.contactEmail },
};
// The real bank details when they are in Site settings; otherwise clearly made-up ones, so the sample shows the layout.
const bank = (b.bankDetails ?? '').trim() || 'Account name: EPmusic (sample)\nBSB: 000-000\nAccount number: 00000000';

const out = join(root, 'samples');
mkdirSync(out, { recursive: true });
const write = async (name, input) => {
  const bytes = await renderInvoicePdf({ ...common, ...input });
  writeFileSync(join(out, name), bytes);
  console.log(`[samples] samples/${name} (${bytes.length} bytes)`);
};

await write('invoice-bank-transfer.pdf', {
  kind: 'invoice', number: 'SAMPLE-0001', issuedAt: issued.toISOString(), dueAt: due.toISOString(),
  lines: [{ description: prize.name, quantity: 1, unitCents: prize.unitAmount }],
  details: [{ label: 'Dates and venue', value: '14 and 15 August 2026, Sample Primary School hall' }],
  bankDetails: bank,
});
await write('receipt-card.pdf', {
  kind: 'receipt', number: 'SAMPLE-0002', issuedAt: issued.toISOString(), paidAt: issued.toISOString(), paymentMethod: 'Card',
  lines: [{ description: prize.name, quantity: 1, unitCents: prize.unitAmount }],
  details: [{ label: 'Licence number', value: 'EP-2026-0002' }, { label: 'Dates and venue', value: '14 and 15 August 2026, Sample Primary School hall' }],
});
await write('receipt-cart.pdf', {
  kind: 'receipt', number: 'SAMPLE-0003', issuedAt: issued.toISOString(), paidAt: issued.toISOString(), paymentMethod: 'Card',
  lines: [
    { description: prize.name, quantity: 1, unitCents: prize.unitAmount },
    { description: extra.name, quantity: 2, unitCents: extra.unitAmount },
    { description: choreo.name, quantity: 1, unitCents: choreo.unitAmount },
  ],
  adjustments: [{ label: 'Promotion code credit', cents: -2000 }],
  details: [{ label: 'Licence number', value: 'EP-2026-0003' }],
});
