// C-14: a perusal script bought for one musical is delivered automatically: the chosen PDF as a signed link,
// the credit code as before. Through HTTP on the built Worker, with the mock Stripe and Resend.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import type { Catalogue } from '../../src/lib/catalogue';
import { createSendLinks } from '../../src/lib/email-resend';
import { handleResend, type ResendEnv } from '../../src/lib/resend-handler';
import { signToken } from '../../src/lib/links';
import { checkDownloads } from './support/downloads';
import {
  buy, buyerAnswers, completedEvent, downloadLinks, emailsTo, isMock, json, mockStripe, orderBySession, postWebhook, skuOf, sql, stack, startCheckout, tokenOf, uniq, worker,
} from './support/helpers';

const TALENT = 'The Talent Show - Perusal Script.pdf';
const GROW = 'When I Grow Up - Perusal Script.pdf';
const XMAS = 'The Christmas Story - Perusal Script.pdf';

describe('perusal script for The Talent Show', () => {
  it('delivers that PDF only, issues the credit code, and tells the owner which musical', async () => {
    const perusal = skuOf('perusal');
    expect(perusal.perusalScripts?.map((e) => e.file)).toEqual([GROW, TALENT, "It's a Jungle Out There - Perusal Script.pdf", 'The Prize - Perusal Script.pdf', XMAS]);

    const b = await buy({ sku: perusal.sku, musical: 'the-talent-show' });
    expect(b.webhook.status).toBe(200);
    expect(b.order).toMatchObject({ status: 'fulfilled', amount_total: perusal.unitAmount, perusal_musical: 'the-talent-show', licence_number: null });
    expect(JSON.parse(b.order.items_json)).toEqual([{ sku: perusal.sku, quantity: 1, unitAmount: perusal.unitAmount }]);

    // Buyer email: the one link, the chosen musical, and the credit code line as before.
    const mail = b.buyerEmail!;
    expect(mail.text).toContain('Perusal script for: The Talent Show');
    const links = downloadLinks(mail);
    expect(links.map((l) => l.label)).toEqual([TALENT]);
    expect(mail.attachments.map((a: any) => a.filename)).toEqual([expect.stringMatching(/^EPmusic-receipt-/)]);
    if (isMock()) {
      const promos = (await mockStripe()).promotionCodes.filter((p: any) => p.metadata?.orderId === b.order.id);
      expect(promos).toHaveLength(1);
      expect(mail.text).toContain(promos[0].code);
      expect(sql('SELECT * FROM promo_credits WHERE earned_order_id = ?', b.order.id)).toMatchObject([{ code: promos[0].code, amount: 5000 }]);
      expect(b.ownerEmail!.text).toContain(promos[0].code);
    }
    expect(b.ownerEmail!.text).toContain('Perusal script for: The Talent Show');

    // The link serves exactly that fixture (bytes, headers, Range).
    await checkDownloads(perusal.sku, links, undefined, [TALENT]);

    // The other musical's file, and the product's other files, are not reachable with this order.
    const key = (f: string) => `products/${perusal.sku}/${f}`;
    const exp = Math.floor(Date.now() / 1000) + 3600;
    for (const other of [key(GROW), key('Script.pdf')]) {
      const t = await signToken({ orderId: b.order.id, key: other, exp }, stack().secrets.downloadKey);
      expect((await worker(`/dl/${t}`)).status, other).toBe(403);
    }
    const own = await signToken({ orderId: b.order.id, key: key(TALENT), exp }, stack().secrets.downloadKey);
    expect((await worker(`/dl/${own}`)).status).toBe(200);
  });

  it('the other mapped musical gets its own PDF', async () => {
    const perusal = skuOf('perusal');
    const b = await buy({ sku: perusal.sku, musical: 'whenigrowup' });
    expect(b.order).toMatchObject({ status: 'fulfilled', perusal_musical: 'whenigrowup' });
    const links = downloadLinks(b.buyerEmail!);
    expect(links.map((l) => l.label)).toEqual([GROW]);
    await checkDownloads(perusal.sku, links, undefined, [GROW]);
    expect(b.ownerEmail!.text).toContain('Perusal script for: When I Grow Up');
  });

  it('The Christmas Story gets its own PDF', async () => {
    const perusal = skuOf('perusal');
    const b = await buy({ sku: perusal.sku, musical: 'christmasmusical' });
    expect(b.order).toMatchObject({ status: 'fulfilled', perusal_musical: 'christmasmusical' });
    const links = downloadLinks(b.buyerEmail!);
    expect(links.map((l) => l.label)).toEqual([XMAS]);
    await checkDownloads(perusal.sku, links, undefined, [XMAS]);
    expect(b.ownerEmail!.text).toContain('Perusal script for: The Christmas Story');
  });

  it('a replayed webhook neither changes the musical nor sends a second email', async () => {
    const perusal = skuOf('perusal');
    const b = await buy({ sku: perusal.sku, musical: 'the-talent-show' });
    expect((await postWebhook(b.event)).status).toBe(200); // same event id: duplicate
    const again = completedEvent(b.session, { email: b.email, school: b.school }); // new event id, same session
    expect((await postWebhook(again)).status).toBe(200);
    expect(orderBySession(b.session.id)).toMatchObject({ status: 'fulfilled', perusal_musical: 'the-talent-show' });
    expect(await emailsTo(b.email)).toHaveLength(1);
  });

  it('checkout refuses a missing, unmapped or tampered musical and never reaches Stripe', async () => {
    const perusal = skuOf('perusal');
    const before = isMock() ? (await mockStripe()).sessions.length : 0;
    for (const body of [
      { sku: perusal.sku }, { sku: perusal.sku, musical: '' }, { sku: perusal.sku, musical: 'the-prize' },
      { sku: perusal.sku, musical: 'The Talent Show' }, { sku: perusal.sku, musical: '../the-talent-show' },
    ]) {
      const res = await worker('/api/checkout', json(body));
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    if (isMock()) expect((await mockStripe()).sessions.length).toBe(before);
  });

  it('prices and the chosen title come from the catalogue, whatever the request says', async () => {
    const perusal = skuOf('perusal');
    const co = await startCheckout({ sku: perusal.sku, musical: 'the-talent-show', unitAmount: 1, price: 1, name: 'Free', musicalTitle: 'Free' });
    expect(co.res.status).toBe(200);
    if (isMock()) {
      const line = co.session._params.line_items[0];
      expect(Number(line.price_data.unit_amount)).toBe(perusal.unitAmount);
      expect(line.price_data.product_data).toMatchObject({ name: perusal.name, description: 'The Talent Show' });
      expect(co.session._params.metadata).toMatchObject({ perusalMusical: 'the-talent-show' });
      expect(co.session._params.custom_fields).toBeUndefined(); // C-17: no Stripe custom fields on a perusal purchase
    }
    expect(orderBySession(co.session.id)).toMatchObject({ status: 'pending', perusal_musical: 'the-talent-show' });
  });

  // C-18: the same purchase as the musical page's perusal block makes it: the reduced answers, this page's musical in a hidden field.
  it('bought from The Talent Show page: the reduced answers, that PDF only, the credit code, and the cancel address returns to the page', async () => {
    const perusal = skuOf('perusal');
    const email = `${uniq('perusal')}@school.test`;
    const school = uniq('St Perusal ');
    const form = { sku: perusal.sku, musical: 'the-talent-show', school, contactName: 'Pat Teacher', email, state: 'vic', howHeard: 'school' };
    const b = await buy(form);
    expect(b.webhook.status).toBe(200);
    expect(b.order).toMatchObject({
      status: 'fulfilled', perusal_musical: 'the-talent-show', customer_email: email, school_name: school, contact_name: 'Pat Teacher',
      how_heard: 'school', performance_dates: null, performance_venue: null, amount_total: perusal.unitAmount,
    });
    if (isMock()) {
      expect(b.session._params.customer_email).toBe(email);
      expect(b.session._params.cancel_url).toMatch(/\/the-talent-show\/#perusal$/);
      expect(b.session._params.custom_fields).toBeUndefined();
      expect(b.session._params.metadata).toMatchObject({ perusalMusical: 'the-talent-show', howHeard: 'school' });
    }
    const links = downloadLinks(b.buyerEmail!);
    expect(links.map((l) => l.label)).toEqual([TALENT]);
    await checkDownloads(perusal.sku, links, undefined, [TALENT]);
    if (isMock()) {
      const promos = (await mockStripe()).promotionCodes.filter((p: any) => p.metadata?.orderId === b.order.id);
      expect(promos).toHaveLength(1);
      expect(b.buyerEmail!.text).toContain(promos[0].code);
    }
  });

  it('a form that was tampered with (another musical, or none) is refused and never reaches Stripe', async () => {
    const perusal = skuOf('perusal');
    const before = isMock() ? (await mockStripe()).sessions.length : 0;
    for (const musical of ['the-prize', 'itsajungleoutthere', undefined]) {
      const res = await worker('/api/checkout', json({ ...buyerAnswers(), sku: perusal.sku, ...(musical ? { musical } : {}) }));
      expect(res.status, String(musical)).toBe(400);
    }
    if (isMock()) expect((await mockStripe()).sessions.length).toBe(before);
  });

  describe('admin resend (handler level, real data)', () => {
    let env: ResendEnv & { DELIVERABLES: unknown };
    let dispose: () => Promise<void>;
    beforeAll(async () => {
      const proxy = await getPlatformProxy({ configPath: join(stack().main.dir, 'wrangler.json'), persist: { path: join(stack().main.persist, 'v3') } });
      env = proxy.env as unknown as typeof env;
      dispose = proxy.dispose;
    }, 60_000);
    afterAll(async () => { await dispose?.(); });

    it('re-issues the link for the chosen musical only', async () => {
      if (!isMock()) return;
      const catalogue = JSON.parse(readFileSync(new URL('../../src/generated/catalogue.json', import.meta.url), 'utf8')) as Catalogue;
      const b = await buy({ sku: skuOf('perusal').sku, musical: 'whenigrowup' });
      const res = await handleResend(
        new Request('http://worker.test/api/admin/resend', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ orderId: b.order.id }) }),
        env, { verifyAccess: async () => ({ subject: 'admin@epmusic.test', email: 'admin@epmusic.test', claims: {} }), sendLinks: createSendLinks({ catalogue }), catalogue },
      );
      expect(res.status).toBe(200);
      const out = await res.json() as { links: { label: string; url: string }[]; sent: boolean };
      expect(out.sent).toBe(true);
      expect(out.links.map((l) => l.label)).toEqual([GROW]);
      const fresh = (await emailsTo(b.email)).at(-1)!;
      expect(fresh.subject).toContain('download links');
      const links = downloadLinks(fresh);
      expect(links.map((l) => l.label)).toEqual([GROW]);
      expect(tokenOf(links[0].url)).toBeTruthy();
      await checkDownloads(skuOf('perusal').sku, links, undefined, [GROW]);
    });
  });
});
