// Writes sample order emails for client review (H2-06), from made-up data:
//   samples/email-buyer.html, samples/email-buyer.txt, samples/email-owner.txt
// Uses the real renderer and the current Site settings > Order emails (defaults
// apply to empty fields). Run: pnpm samples:email (Node 22+ imports the
// TypeScript renderer directly).
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderBuyerEmail, renderOwnerEmail } from '../src/lib/email.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const settings = JSON.parse(readFileSync(join(root, 'content/settings/settings.json'), 'utf8'));
const emails = settings.emails ?? {};

const licence = { number: 'EP-2026-0002', expiresAt: '2028-09-02T00:00:00.000Z' };
const buyer = renderBuyerEmail({
  orderId: 'ord_sample_0001', musical: 'The Prize', school: 'Sample Primary School', licence,
  links: [
    { label: 'Script.pdf', url: 'https://www.epmusic.com.au/dl/SAMPLE-LINK-1' },
    { label: 'Backing tracks.zip', url: 'https://www.epmusic.com.au/dl/SAMPLE-LINK-2' },
    { label: 'EP-2026-0002.pdf', url: 'https://www.epmusic.com.au/dl/SAMPLE-LINK-3' },
  ],
  linksExpireAt: '2026-04-01T00:00:00.000Z', invoiceUrl: 'https://invoice.stripe.com/i/sample',
}, emails);
const owner = renderOwnerEmail({
  orderId: 'ord_sample_0001', musical: 'The Prize', productName: 'The Prize (script, music and licence)',
  school: 'Sample Primary School', buyerEmail: 'teacher@sample.example', performances: 4,
  datesAndVenue: '14 and 15 August 2026, Sample Primary School hall',
  amountCents: 22500, catalogueTotalCents: 25000, licence,
  paymentUrl: 'https://dashboard.stripe.com/test/payments/pi_sample',
}, emails);

const out = join(root, 'samples');
mkdirSync(out, { recursive: true });
const write = (name, body) => { writeFileSync(join(out, name), body); console.log(`[samples] samples/${name}`); };
write('email-buyer.html', buyer.html + '\n');
write('email-buyer.txt', `Subject: ${buyer.subject}\n\n${buyer.text}`);
write('email-owner.txt', `Subject: ${owner.subject}\n\n${owner.text}`);
