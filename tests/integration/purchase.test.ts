// Every SKU in the catalogue, from POST /api/checkout to the buyer's download links, through HTTP only.
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { FIXTURE_FILES } from './support/constants';
import { checkDownloads } from './support/downloads';
import { pdfText } from '../unit/helpers/pdf-text';
import {
  buy, downloadLinks, emailsTo, isMock, licenceFor, licenceNumberIn, mockStripe, mockStripeRequests, orderBySession,
  buyerAnswers, skuOf, sql, stack, startCheckout, tokenExpiry, tokenOf, worker, json,
} from './support/helpers';

const skus = () => stack().skus;
describe('every SKU: checkout -> webhook -> fulfilment', () => {
  it('the catalogue has the SKUs these tests expect', () => {
    expect(skus().length).toBeGreaterThanOrEqual(10);
    for (const kind of ['package', 'choreography', 'licence', 'perusal']) expect(skus().some((s) => s.kind === kind)).toBe(true);
  });

  // Registered at collection time from the catalogue file so each SKU is its own named test.
  for (const sku of loadSkus()) {
    it(`${sku.kind}: ${sku.sku}`, async () => {
      // C-14: a perusal purchase names the musical (the buy panel posts it).
      const choice = sku.kind === 'perusal' ? { musical: sku.perusalScripts![0].musical } : {};
      const co = await startCheckout({ sku: sku.sku, ...choice });
      expect(co.res.status).toBe(200);
      if (isMock()) {
        // Prices come from the catalogue: one line at the catalogue price, whatever the request said.
        const lines = co.session._params.line_items;
        expect(lines).toHaveLength(1);
        expect(Number(lines[0].price_data.unit_amount)).toBe(sku.unitAmount);
        expect(lines[0].price_data.product_data.name).toBe(sku.name);
        expect(co.session.amount_total).toBe(sku.unitAmount);
        expect(co.session._params.mode).toBe('payment');
      }
      expect(orderBySession(co.session.id)).toMatchObject({ status: 'pending', amount_total: sku.unitAmount, currency: 'aud' });

      const bought = await buy({ sku: sku.sku, ...choice });
      const { order, buyerEmail, ownerEmail } = bought;
      expect(bought.webhook.status).toBe(200);
      expect(order).toMatchObject({ status: 'fulfilled', customer_email: bought.email, school_name: bought.school, amount_total: sku.unitAmount });

      // Licence row and PDF: packages and licences only.
      const licences = licenceFor(order.id);
      const needsLicence = sku.kind === 'package' || sku.kind === 'licence';
      expect(licences).toHaveLength(needsLicence ? 1 : 0);

      expect(buyerEmail, 'buyer email').toBeTruthy();
      expect(buyerEmail!.subject).toContain(sku.musicalTitle || sku.name);
      expect(ownerEmail, 'owner email').toBeTruthy();
      expect(ownerEmail!.text).toContain(bought.email);
      expect(ownerEmail!.text).toContain(bought.school);

      const links = downloadLinks(buyerEmail!);
      const chosenFile = sku.kind === 'perusal' ? sku.perusalScripts![0].file : undefined;
      // A perusal purchase gets the chosen musical's PDF only; every other product gets all its files.
      expect(links.map((l) => l.label).filter((l) => !l.startsWith('EP-')))
        .toEqual(chosenFile ? [chosenFile] : FIXTURE_FILES.map((f) => f.split('/').pop()));
      // C-19: a choreography purchase gets its YouTube playlist in the email, before the download links (which still follow);
      // the owner is told too. Every other product gets nothing about a playlist.
      if (sku.kind === 'choreography') {
        expect(sku.playlistUrl, 'catalogue playlist').toMatch(/^https:\/\/www\.youtube\.com\/playlist\?list=/);
        expect(buyerEmail!.text).toContain(`- Watch your choreography videos: ${sku.playlistUrl}`);
        expect(buyerEmail!.text.indexOf(sku.playlistUrl!)).toBeLessThan(buyerEmail!.text.indexOf('/dl/'));
        expect(buyerEmail!.html).toContain(`href="${sku.playlistUrl}"`);
        expect(ownerEmail!.text).toContain(`Choreography playlist: ${sku.playlistUrl}`);
      } else {
        expect(buyerEmail!.text + buyerEmail!.html + ownerEmail!.text, `${sku.sku} email`).not.toMatch(/youtube|Watch your choreography videos|Choreography playlist/);
      }
      let pdf: Buffer | undefined;
      if (needsLicence) {
        const lic = licences[0];
        expect(lic.licence_number).toMatch(/^EP-\d{4}-\d{4}$/);
        expect(licenceNumberIn(buyerEmail!.text)).toBe(lic.licence_number);
        expect(lic).toMatchObject({ school_name: bought.school, performances: sku.kind === 'licence' ? 1 : 2, amends_licence_number: null });
        expect(order.licence_number).toBe(lic.licence_number);
        expect(buyerEmail!.attachments).toHaveLength(2);
        expect(buyerEmail!.attachments[1].filename).toMatch(/^EPmusic-receipt-/);
        expect(buyerEmail!.attachments[0].filename).toBe(`${lic.licence_number}.pdf`);
        pdf = Buffer.from(buyerEmail!.attachments[0].content, 'base64');
        expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
        // C-15: the licence follows the template and is for the performances paid for (package: 2, licence sku: 1).
        const text = pdfText(new Uint8Array(pdf)).replace(/\s+/g, ' ');
        expect(text).toContain('PERFORMING RIGHTS LICENCE');
        expect(text).toContain(lic.licence_number);
        expect(text).toContain(bought.school);
        expect(text).toContain('Conditions of this performing rights licence:');
        expect(text).toContain(sku.kind === 'licence' ? 'give ONE performance of the above-named musical;' : 'give TWO performances of the above-named musical;');
        expect(text).toContain(sku.kind === 'licence' ? 'musical ONCE to a non-paying' : 'musical TWICE to a non-paying');
        expect(text).not.toContain('INSERT NUMBER');
        expect(links.some((l) => l.label === `${lic.licence_number}.pdf`), 'licence PDF link in email').toBe(true);
        expect(ownerEmail!.text).toContain(lic.licence_number);
      } else {
        expect(buyerEmail!.attachments.map((a: any) => a.filename)).toEqual([expect.stringMatching(/^EPmusic-receipt-/)]);
        expect(order.licence_number).toBeNull();
      }
      await checkDownloads(sku.sku, links, pdf, chosenFile ? [chosenFile] : []);

      // Links expire after DOWNLOAD_LINK_DAYS (7 here).
      const exp = tokenExpiry(tokenOf(links[0].url));
      expect(Math.abs(exp - (Date.now() / 1000 + stack().secrets.downloadDays * 86400))).toBeLessThan(300);

      if (isMock()) {
        // The invoice link comes from the Stripe invoice the session created.
        expect(buyerEmail!.text).toContain('https://invoice.stripe.test/i/');
        const promos = (await mockStripe()).promotionCodes.filter((p: any) => p.metadata?.orderId === order.id);
        if (sku.kind === 'perusal') {
          expect(promos).toHaveLength(1);
          const p = promos[0];
          expect(p).toMatchObject({ max_redemptions: '1', restrictions: { minimum_amount: '20000', minimum_amount_currency: 'aud' } });
          expect(p.coupon).toMatchObject({ amount_off: '5000', currency: 'aud', duration: 'once' });
          expect(p.code).toMatch(/^PERUSAL-[A-Z0-9]{8}$/);
          expect(buyerEmail!.text).toContain(p.code);
          expect(buyerEmail!.text).toContain('$50');
          expect(ownerEmail!.text).toContain(p.code);
          expect(sql('SELECT * FROM promo_credits WHERE code = ?', p.code)).toMatchObject([{ earned_order_id: order.id, amount: 5000, redeemed_order_id: null }]);
        } else {
          expect(promos).toHaveLength(0);
        }
      }
    });
  }
});

/** Reads the catalogue the suite was built from (generated by pnpm build). */
function loadSkus() {
  const cat = JSON.parse(readFileSync(new URL('../../src/generated/catalogue.json', import.meta.url), 'utf8'));
  return Object.values(cat.products) as { sku: string; kind: string; unitAmount: number; name: string; musicalTitle: string | null; playlistUrl?: string; perusalScripts?: { musical: string; musicalTitle: string; file: string }[] }[];
}

describe('package with 4 performances', () => {
  it('adds an extra-licence line (quantity 2) and issues a 4-performance licence', async () => {
    const pkg = skuOf('package');
    const lic = skuOf('licence');
    const bought = await buy({ sku: pkg.sku, performances: 4 });
    expect(bought.webhook.status).toBe(200);
    const total = pkg.unitAmount + 2 * lic.unitAmount;
    if (isMock()) {
      const lines = bought.session._params.line_items;
      expect(lines).toHaveLength(2);
      expect(lines.map((l: any) => [Number(l.quantity), Number(l.price_data.unit_amount), l.price_data.product_data.name])).toEqual([
        [1, pkg.unitAmount, pkg.name], [2, lic.unitAmount, lic.name],
      ]);
      expect(bought.session.amount_total).toBe(total);
    }
    expect(bought.order).toMatchObject({ status: 'fulfilled', performances: 4, amount_total: total });
    expect(JSON.parse(bought.order.items_json)).toEqual([
      { sku: pkg.sku, quantity: 1, unitAmount: pkg.unitAmount }, { sku: lic.sku, quantity: 2, unitAmount: lic.unitAmount },
    ]);
    expect(licenceFor(bought.order.id)).toMatchObject([{ performances: 4 }]);
    // C-18: the extra licence product is hidden from the buy page but checkout still sells it, and the licence PDF prints FOUR.
    const text = pdfText(new Uint8Array(Buffer.from(bought.buyerEmail!.attachments[0].content, 'base64'))).replace(/\s+/g, ' ');
    expect(text).toContain('FOUR performances');
    expect(text).toContain('FOUR TIMES');
    expect(bought.ownerEmail!.text).toMatch(/Performances:\s*4/);
    // Only the package's files are downloadable: the extra-licence line has no deliverable of its own.
    const links = downloadLinks(bought.buyerEmail!);
    await checkDownloads(pkg.sku, links, Buffer.from(bought.buyerEmail!.attachments[0].content, 'base64'));
  });

  it('refuses more than the maximum performances and ignores prices in the request', async () => {
    const pkg = skuOf('package');
    const tooMany = await worker('/api/checkout', json({ ...buyerAnswers(), sku: pkg.sku, performances: 7 }));
    expect(tooMany.status).toBe(400);
    const before = (await mockStripeRequests()).length;
    const cheat = await startCheckout({ sku: pkg.sku, unitAmount: 1, price: 1, amount: 1, name: 'free' });
    expect(cheat.res.status).toBe(200);
    if (isMock()) {
      expect(cheat.session.amount_total).toBe(pkg.unitAmount);
      expect((await mockStripeRequests()).length).toBeGreaterThan(before);
    }
    const unknown = await worker('/api/checkout', json({ ...buyerAnswers(), sku: 'no-such-sku' }));
    expect(unknown.status).toBe(400);
  });
});
