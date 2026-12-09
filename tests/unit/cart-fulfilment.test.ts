// C-20: webhook fulfilment of a cart (several products in one order) with the real steps, on Miniflare D1 and R2,
// mocked Stripe (perusal credit, invoice lookup) and mocked Resend. Covers a mixed cart, replays, a partial failure
// then a retry, two perusal lines, the rebuild from metadata, refunds, /dl/, the admin resend and the orders API.
import { resolve } from 'node:path';
import Stripe from 'stripe';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPlatformProxy } from 'wrangler';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { buildCheckout } from '../../src/lib/checkout';
import { createPendingOrder, getOrderById, type D1Database, type LicenceRow, type OrderRow } from '../../src/lib/db';
import { handleDownload } from '../../src/lib/download-handler';
import { createSendLinks } from '../../src/lib/email-resend';
import { handleListOrders, handleOrderDetail } from '../../src/lib/manage-orders';
import { resendOrderLinks } from '../../src/lib/resend-handler';
import { handleWebhook, type WebhookEnv } from '../../src/lib/webhook-handler';
import { resetDb } from './helpers/d1';
import { pdfText } from './helpers/pdf-text';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));

const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(catalogue.products);
const pkgOf = (m: string) => all.find((p) => p.kind === 'package' && p.musical === m)!;
const prize = pkgOf('the-prize');
const talent = pkgOf('the-talent-show');
const choreo = all.find((p) => p.kind === 'choreography' && p.musical === 'itsajungleoutthere')!;
const perusal = all.find((p) => p.kind === 'perusal')!;
const licence = all.find((p) => p.kind === 'licence')!;
const whenFile = perusal.perusalScripts!.find((e) => e.musical === 'whenigrowup')!.file;
const talentFile = perusal.perusalScripts!.find((e) => e.musical === 'the-talent-show')!.file;

const SECRET = 'whsec_test_cart_secret';
const signer = new Stripe('sk_test_signer');
const NOW = new Date('2026-11-29T01:02:03.000Z');
const SITE = 'https://shop.example.test';

let db: D1Database;
let r2: any;
let dispose: () => Promise<void>;
beforeAll(async () => {
  const proxy = await getPlatformProxy<{ DB: any; DELIVERABLES: any }>({ persist: false });
  db = proxy.env.DB;
  r2 = proxy.env.DELIVERABLES;
  dispose = proxy.dispose;
  for (const sku of [prize.sku, talent.sku, choreo.sku]) {
    await r2.put(`products/${sku}/Script.pdf`, `script of ${sku}`);
    await r2.put(`products/${sku}/01 Overture.mp3`, `track of ${sku}`);
  }
  await r2.put(`products/${perusal.sku}/${whenFile}`, 'when perusal');
  await r2.put(`products/${perusal.sku}/${talentFile}`, 'talent perusal');
}, 60000);
afterAll(async () => { await dispose?.(); });

// ------------------------------------------------- mocked Resend and Stripe

interface Mail { to: string; subject: string; text: string; html: string; attachments?: { filename: string; content: string }[]; idem: string }
let mails: Mail[] = [];
let attempts: Mail[] = [];
let failMail: ((m: Mail, n: number) => boolean) | null = null;
const resendFetch = (async (_url: unknown, init: RequestInit) => {
  const b = JSON.parse(String(init.body));
  const m: Mail = { to: b.to[0], subject: b.subject, text: b.text, html: b.html, attachments: b.attachments, idem: (init.headers as Record<string, string>)['idempotency-key'] };
  attempts.push(m);
  if (failMail?.(m, attempts.length)) return new Response('{"message":"down"}', { status: 500 });
  mails.push(m);
  return new Response(JSON.stringify({ id: `em_${mails.length}` }), { status: 200 });
}) as unknown as typeof fetch;

let stripeCalls: { method: string; path: string; idem: string | null; form: URLSearchParams }[] = [];
const coupons = new Set<string>();
const stripeFetch = (async (url: unknown, init: RequestInit) => {
  const u = new URL(String(url));
  const headers = new Headers(init.headers as HeadersInit);
  const form = new URLSearchParams(typeof init.body === 'string' ? init.body : '');
  const method = init.method ?? 'GET';
  stripeCalls.push({ method, path: u.pathname, idem: headers.get('idempotency-key'), form });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
  let m: RegExpMatchArray | null;
  if (method === 'GET' && (m = u.pathname.match(/^\/v1\/coupons\/(.+)$/))) {
    return coupons.has(m[1]) ? json({ id: m[1], object: 'coupon' }) : json({ error: { type: 'invalid_request_error', code: 'resource_missing', message: 'No such coupon' } }, 404);
  }
  if (method === 'POST' && u.pathname === '/v1/coupons') { coupons.add(form.get('id')!); return json({ id: form.get('id'), object: 'coupon' }); }
  if (method === 'POST' && u.pathname === '/v1/promotion_codes') return json({ id: `promo_${stripeCalls.length}`, object: 'promotion_code', code: form.get('code') });
  if (method === 'GET' && (m = u.pathname.match(/^\/v1\/invoices\/(.+)$/))) return json({ id: m[1], object: 'invoice', hosted_invoice_url: `https://invoice.stripe.test/${m[1]}` });
  return json({ error: { message: `unexpected ${method} ${u.pathname}` } }, 500);
}) as unknown as typeof fetch;

const ENV = {
  STRIPE_SECRET_KEY: 'sk_test_fake', STRIPE_WEBHOOK_SECRET: SECRET,
  DOWNLOAD_SIGNING_KEY: 'test-signing-key-0123456789abcdef-not-real', SITE_URL: SITE,
  RESEND_API_KEY: 're_test_fake_key', OWNER_EMAIL: 'owner@example.test', PRODUCT_LISTING_CACHE_SECONDS: '0',
};
const env = (): WebhookEnv => ({ ...ENV, DB: db, DELIVERABLES: r2 });

beforeEach(async () => {
  await resetDb(db);
  mails = []; attempts = []; failMail = null; stripeCalls = []; coupons.clear();
  vi.stubGlobal('fetch', resendFetch);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// ------------------------------------------------- a cart through /api/checkout's builder and the webhook

const ANSWERS = { school: 'Cart Primary School', contactName: 'Pat Cart', email: 'pat@cart.example', state: 'vic', howHeard: 'school', performanceDates: '12 June', performanceVenue: 'The hall' };
/** The owner's scenario: the packages of two musicals with different performances, a choreography, a perusal for a third musical. */
const MIXED = [{ sku: prize.sku, performances: 4 }, { sku: talent.sku, performances: 3 }, { sku: choreo.sku }, { sku: perusal.sku, musical: 'whenigrowup' }];
let seq = 0;

/** What /api/checkout does: build from the catalogue, write the pending order. Returns the session Stripe would send back. */
async function checkout(items: unknown[], o: { insert?: boolean } = {}) {
  const orderId = `ord_cart_${++seq}`;
  const built = buildCheckout({ ...ANSWERS, items }, catalogue, { siteUrl: SITE, orderId });
  const sessionId = `cs_test_cart_${seq}`;
  if (o.insert !== false) {
    const a = built.answers;
    await createPendingOrder(db, {
      id: orderId, stripeSessionId: sessionId, customerEmail: a.email, schoolName: a.school, contactName: a.contactName,
      howHeard: a.howHeard, howHeardOther: a.howHeardOther, performanceDates: a.performanceDates, performanceVenue: a.performanceVenue,
      performanceDetails: built.performanceDetails, performances: built.performances, items: built.items, amountTotal: built.amountTotal,
      perusalMusical: built.perusalMusical ?? null,
    });
  }
  const session = {
    id: sessionId, object: 'checkout.session', mode: 'payment', payment_status: 'paid', status: 'complete',
    amount_total: built.amountTotal, currency: 'aud', customer_email: built.answers.email,
    customer_details: { email: built.answers.email, name: 'Pat' }, custom_fields: [], metadata: built.params.metadata as Record<string, string>,
    payment_intent: `pi_cart_${seq}`, invoice: `in_cart_${seq}`, livemode: false, total_details: { amount_discount: 0 },
  };
  return { orderId, built, session };
}

const event = (type: string, object: unknown, id: string) => ({
  id, object: 'event', api_version: '2026-11-18', created: Math.floor(Date.now() / 1000), livemode: false, pending_webhooks: 1,
  request: { id: null, idempotency_key: null }, type, data: { object },
});
function deliver(evt: unknown) {
  const payload = JSON.stringify(evt);
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: SECRET });
  return handleWebhook(new Request(`${SITE}/api/webhook`, { method: 'POST', headers: { 'stripe-signature': header }, body: payload }),
    env(), { catalogue, fetch: stripeFetch, now: () => NOW });
}

const order = async (id: string) => (await getOrderById(db, id)) as OrderRow;
const licencesOf = async (id: string) =>
  (await db.prepare('SELECT * FROM licences WHERE order_id = ? ORDER BY licence_number').bind(id).all<LicenceRow>()).results;
const stepsOf = async (id: string) =>
  (await db.prepare('SELECT step FROM fulfilment_steps WHERE order_id = ? ORDER BY step').bind(id).all<{ step: string }>()).results.map((r) => r.step);
const counter = async () => (await db.prepare('SELECT last FROM licence_counters').first<{ last: number }>())?.last ?? 0;
const links = (m: Mail) => [...m.text.matchAll(/^- (.+?): (https?:\/\/\S+\/dl\/\S+)$/gm)].map((x) => ({ label: x[1], url: x[2] }));
const buyerMails = () => mails.filter((m) => m.to === ANSWERS.email);
const ownerMails = () => mails.filter((m) => m.to === 'owner@example.test');
const download = (url: string) => handleDownload(new Request(url), url.slice(url.indexOf('/dl/') + 4), { ...ENV, DB: db, DELIVERABLES: r2 }, { catalogue, now: () => NOW });

describe('a mixed cart, paid by card', () => {
  it('two licences (own numbers and counts), two PDFs attached, every link, the playlist, the credit code, one email each', async () => {
    const { orderId, session } = await checkout(MIXED);
    const res = await deliver(event('checkout.session.completed', session, 'evt_cart_1'));
    expect(res.status).toBe(200);

    const o = await order(orderId);
    expect(o.status).toBe('fulfilled');
    const lic = await licencesOf(orderId);
    expect(lic.map((l) => [l.musical_slug, l.performances, l.school_name])).toEqual([
      ['the-prize', 4, 'Cart Primary School'], ['the-talent-show', 3, 'Cart Primary School'],
    ]);
    const [prizeLic, talentLic] = lic;
    expect(prizeLic.licence_number).toBe('EP-2026-0001');
    expect(talentLic.licence_number).toBe('EP-2026-0002');
    // The order row keeps the FIRST licence for older readers.
    expect(o.licence_number).toBe(prizeLic.licence_number);

    // One PDF per licence in R2, each with its own musical and count.
    for (const [l, title, words] of [[prizeLic, 'The Prize', 'four'], [talentLic, 'The Talent Show', 'three']] as const) {
      const obj = await r2.get(`licences/${orderId}/${l.licence_number}.pdf`);
      expect(obj, l.licence_number).toBeTruthy();
      const text = pdfText(new Uint8Array(await obj.arrayBuffer()));
      expect(text).toContain(l.licence_number);
      expect(text).toContain(title);
      expect(text.toLowerCase()).toContain(words);
    }

    expect(buyerMails()).toHaveLength(1);
    expect(ownerMails()).toHaveLength(1);
    const buyer = buyerMails()[0];
    expect(buyer.idem).toBe(`${orderId}:buyer-email`);
    expect(buyer.subject).toBe("Your EPmusic order: The Prize, The Talent Show, It's A Jungle Out There, Perusal Scripts");
    expect(buyer.attachments!.map((a) => a.filename)).toEqual([`${prizeLic.licence_number}.pdf`, `${talentLic.licence_number}.pdf`, expect.stringMatching(/^EPmusic-receipt-.+\.pdf$/)]);
    for (const a of buyer.attachments!) expect(Buffer.from(a.content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
    // A section per item, in cart order, each with its links.
    const t = buyer.text;
    const at = (s: string) => { const i = t.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };
    expect(at(`Product: ${prize.name}`)).toBeLessThan(at(`Product: ${talent.name}`));
    expect(at(`Product: ${talent.name}`)).toBeLessThan(at(`Product: ${choreo.name}`));
    expect(at(`Product: ${choreo.name}`)).toBeLessThan(at(`Product: ${perusal.name}`));
    expect(t).toContain('Performances: 4');
    expect(t).toContain('Performances: 3');
    expect(t).toContain(`Licence number: ${prizeLic.licence_number}`);
    expect(t).toContain(`Your Performing Rights Licence ${prizeLic.licence_number} is attached as a PDF.`);
    expect(t).toContain(`Your Performing Rights Licence ${talentLic.licence_number} is attached as a PDF.`);
    expect(t).toContain(`- Watch your choreography videos: ${choreo.playlistUrl}`);
    expect(t).toContain('Perusal script for: When I Grow Up');
    const credit = await db.prepare('SELECT * FROM promo_credits WHERE earned_order_id = ?').bind(orderId).all<{ code: string }>();
    expect(credit.results).toHaveLength(1);
    expect(t).toContain(`credit code is ${credit.results[0].code}`);
    expect(t).toContain(`https://invoice.stripe.test/in_cart_${seq}`);
    expect(t).toContain('School: Cart Primary School');
    expect(t).toContain('Performance venue: The hall');

    const labels = links(buyer).map((l) => l.label);
    expect(labels).toEqual([
      'Script.pdf', '01 Overture.mp3', `${prizeLic.licence_number}.pdf`,
      'Script.pdf', '01 Overture.mp3', `${talentLic.licence_number}.pdf`,
      'Script.pdf', '01 Overture.mp3',
      whenFile,
    ]);
    // Every link works, and the other perusal file is not this order's.
    for (const l of links(buyer)) expect((await download(l.url)).status, l.label).toBe(200);

    const owner = ownerMails()[0];
    expect(owner.subject).toBe(`New order ${orderId}: The Prize, The Talent Show, It's A Jungle Out There, Perusal Scripts for Cart Primary School`);
    for (const s of [prize.name, talent.name, choreo.name, perusal.name, prizeLic.licence_number, talentLic.licence_number,
      'Buyer email: pat@cart.example', 'Contact person: Pat Cart', 'How they heard about us: Another school or teacher',
      `Choreography playlist: ${choreo.playlistUrl}`, `Perusal credit code issued: ${credit.results[0].code}`, 'Perusal script for: When I Grow Up',
      'Files sent: Script.pdf, 01 Overture.mp3', `Files sent: ${whenFile}`]) expect(owner.text, s).toContain(s);
    expect(owner.attachments).toBeUndefined();

    expect(await stepsOf(orderId)).toEqual(['buyer-email', 'owner-email', 'perusal-credit']);
    expect(stripeCalls.filter((c) => c.path === '/v1/promotion_codes').map((c) => c.idem)).toEqual([`${orderId}:perusal-promo`]);
  });

  it('a replayed event and a second event for the same session send nothing more and issue no licence', async () => {
    const { orderId, session } = await checkout(MIXED);
    await deliver(event('checkout.session.completed', session, 'evt_cart_r1'));
    const again = await deliver(event('checkout.session.completed', session, 'evt_cart_r1'));
    expect(await again.json()).toEqual({ received: true, duplicate: true });
    expect((await deliver(event('checkout.session.async_payment_succeeded', session, 'evt_cart_r2'))).status).toBe(200);
    expect(mails).toHaveLength(2);
    expect(await licencesOf(orderId)).toHaveLength(2);
    expect(await counter()).toBe(2);
  });

  it('a failure after the buyer email, then a retry: one buyer email, the same two licence numbers, one owner email', async () => {
    const { orderId, session } = await checkout(MIXED);
    failMail = (m) => m.to === 'owner@example.test';
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_f1'))).status).toBe(500);
    expect((await order(orderId)).status).toBe('paid');
    const first = (await licencesOf(orderId)).map((l) => l.licence_number);
    expect(first).toHaveLength(2);
    expect(buyerMails()).toHaveLength(1);

    failMail = null;
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_f1'))).status).toBe(200);
    expect((await order(orderId)).status).toBe('fulfilled');
    expect((await licencesOf(orderId)).map((l) => l.licence_number)).toEqual(first);
    expect(await counter()).toBe(2);
    expect(buyerMails()).toHaveLength(1);
    expect(ownerMails()).toHaveLength(1);
    // The owner email of the retry still names both licences and the credit code (read back from D1).
    expect(ownerMails()[0].text).toContain(first[1]);
    expect(ownerMails()[0].text).toContain('Perusal credit code issued: PERUSAL-');
    expect(stripeCalls.filter((c) => c.path === '/v1/promotion_codes')).toHaveLength(1);
  });

  it('a failed buyer email, then a retry: one buyer email with both PDFs, no new licence number', async () => {
    const { orderId, session } = await checkout(MIXED);
    failMail = (m) => m.to === ANSWERS.email;
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_b1'))).status).toBe(500);
    failMail = null;
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_b1'))).status).toBe(200);
    expect(buyerMails()).toHaveLength(1);
    expect(buyerMails()[0].attachments).toHaveLength(3);
    expect(await counter()).toBe(2);
    expect((await licencesOf(orderId)).map((l) => l.licence_number)).toEqual(['EP-2026-0001', 'EP-2026-0002']);
  });

  it('rebuilds the order from the session metadata when the pending insert failed', async () => {
    const { orderId, built, session } = await checkout(MIXED, { insert: false });
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_rb'))).status).toBe(200);
    const o = await order(orderId);
    expect(o.status).toBe('fulfilled');
    expect(JSON.parse(o.items_json)).toEqual(built.items);
    expect(o.perusal_musical).toBe('whenigrowup');
    expect(o.school_name).toBe('Cart Primary School');
    expect(await licencesOf(orderId)).toHaveLength(2);
  });

  it('a rebuild with tampered metadata is refused (500, Stripe retries), never guessed', async () => {
    const { session } = await checkout(MIXED, { insert: false });
    const bad = { ...session, metadata: { ...session.metadata, item_2: `${talent.sku}|9|` } };
    expect((await deliver(event('checkout.session.completed', bad, 'evt_cart_bad'))).status).toBe(500);
    const bad2 = { ...session, id: 'cs_test_bad2', metadata: { ...session.metadata, item_4: `${perusal.sku}||the-talent-show`, item_2: `${talent.sku}|2|` } };
    expect((await deliver(event('checkout.session.completed', bad2, 'evt_cart_bad2'))).status).toBe(500);
    expect(mails).toHaveLength(0);
  });

  it('two perusal lines: one code each, recorded per item, and a retry issues no third code', async () => {
    const { orderId, session } = await checkout([{ sku: perusal.sku, musical: 'whenigrowup' }, { sku: perusal.sku, musical: 'the-talent-show' }]);
    failMail = (m) => m.to === ANSWERS.email;
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_p1'))).status).toBe(500);
    failMail = null;
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_p1'))).status).toBe(200);
    const codes = (await db.prepare('SELECT code FROM promo_credits WHERE earned_order_id = ? ORDER BY code').bind(orderId).all<{ code: string }>()).results;
    expect(codes).toHaveLength(2);
    expect(stripeCalls.filter((c) => c.path === '/v1/promotion_codes').map((c) => c.idem).sort())
      .toEqual([`${orderId}:perusal-promo:the-talent-show`, `${orderId}:perusal-promo:whenigrowup`]);
    expect(await stepsOf(orderId)).toEqual(['buyer-email', 'owner-email', 'perusal-credit', 'perusal-credit:the-talent-show', 'perusal-credit:whenigrowup']);
    const t = buyerMails()[0].text;
    for (const c of codes) expect(t).toContain(c.code);
    expect(links(buyerMails()[0]).map((l) => l.label)).toEqual([whenFile, talentFile]);
    expect(buyerMails()[0].attachments).toEqual([expect.objectContaining({ filename: expect.stringMatching(/^EPmusic-receipt-/) })]);
  });

  it('a cart of one product behaves as a single-product order (same steps, one attachment, its own wording)', async () => {
    const { orderId, session } = await checkout([{ sku: prize.sku, performances: 4 }]);
    expect((await deliver(event('checkout.session.completed', session, 'evt_cart_one'))).status).toBe(200);
    const b = buyerMails()[0];
    expect(b.subject).toBe('Your EPmusic order: The Prize');
    expect(b.text).toContain('complete musical package for The Prize by EPmusic!');
    expect(b.text).toContain('Musical: The Prize');
    expect(b.attachments).toHaveLength(2);
    expect((await licencesOf(orderId)).map((l) => l.performances)).toEqual([4]);
    expect(await stepsOf(orderId)).toEqual(['buyer-email', 'owner-email', 'perusal-credit']);
  });
});

describe('refunds of a cart', () => {
  it('a full refund refuses every link of the order; a partial refund changes nothing', async () => {
    const { orderId, session } = await checkout(MIXED);
    await deliver(event('checkout.session.completed', session, 'evt_cart_rf0'));
    const all = links(buyerMails()[0]);
    expect(all.length).toBe(9);

    const charge = (over: object) => ({ id: 'ch_1', object: 'charge', payment_intent: session.payment_intent, amount: session.amount_total, amount_refunded: 0, refunded: false, ...over });
    expect((await deliver(event('charge.refunded', charge({ amount_refunded: 100 }), 'evt_cart_rf1'))).status).toBe(200);
    expect((await order(orderId)).status).toBe('fulfilled');
    expect((await download(all[5].url)).status).toBe(200);

    expect((await deliver(event('charge.refunded', charge({ amount_refunded: session.amount_total, refunded: true }), 'evt_cart_rf2'))).status).toBe(200);
    expect((await order(orderId)).status).toBe('refunded');
    for (const l of all) expect((await download(l.url)).status, l.label).toBe(410);
  });
});

describe('an invoice request for a cart, paid out of band', () => {
  it('invoice.paid fulfils every line through the same code', async () => {
    const orderId = 'ord_inv_cart';
    const built = buildCheckout({ ...ANSWERS, items: MIXED }, catalogue, { siteUrl: 'https://invoice.invalid', orderId });
    await createPendingOrder(db, {
      id: orderId, stripeSessionId: `invreq_${orderId}`, customerEmail: ANSWERS.email, schoolName: ANSWERS.school,
      performances: built.performances, items: built.items, amountTotal: built.amountTotal, perusalMusical: built.perusalMusical ?? null,
    });
    const inv = {
      id: 'in_req_1', object: 'invoice', status: 'paid', amount_paid: 0, amount_paid_off_stripe: built.amountTotal, total: built.amountTotal,
      currency: 'aud', customer_email: ANSWERS.email, metadata: { orderId, performances: String(built.performances) },
      custom_fields: [{ name: 'School or organisation name', value: ANSWERS.school }], payments: { object: 'list', data: [] },
      hosted_invoice_url: 'https://invoice.stripe.test/in_req_1', livemode: false,
    };
    expect((await deliver(event('invoice.paid', inv, 'evt_inv_cart'))).status).toBe(200);
    expect((await order(orderId)).status).toBe('fulfilled');
    expect((await licencesOf(orderId)).map((l) => [l.musical_slug, l.performances])).toEqual([['the-prize', 4], ['the-talent-show', 3]]);
    expect(buyerMails()).toHaveLength(1);
    expect(buyerMails()[0].attachments).toHaveLength(3);
    expect(links(buyerMails()[0])).toHaveLength(9);
    expect((await deliver(event('invoice.paid', inv, 'evt_inv_cart_2'))).status).toBe(200);
    expect(buyerMails()).toHaveLength(1);
  });
});

describe('resend and the orders API for a cart', () => {
  it('the resend re-issues the links of every line with all playlists and licences', async () => {
    const { orderId, session } = await checkout([...MIXED, { sku: all.find((p) => p.kind === 'choreography' && p.musical === 'the-prize')!.sku }]);
    await deliver(event('checkout.session.completed', session, 'evt_cart_rs'));
    mails = [];
    const r = await resendOrderLinks(await order(orderId), { ...ENV, DB: db, DELIVERABLES: r2 } as any, {
      catalogue, now: () => NOW, sendLinks: createSendLinks({ catalogue, now: () => NOW }), requestedBy: 'admin', log: () => {},
    });
    expect(r.status).toBe(200);
    const items = r.body.items as { sku: string; licenceNumber: string | null; links: unknown[] }[];
    expect(items.map((i) => [i.sku, i.licenceNumber, i.links.length])).toEqual([
      [prize.sku, 'EP-2026-0001', 3], [talent.sku, 'EP-2026-0002', 3], [choreo.sku, null, 2], [perusal.sku, null, 1], [items[4].sku, null, 0],
    ]);
    expect((r.body.links as unknown[]).length).toBe(9);
    expect(mails).toHaveLength(1);
    const m = mails[0];
    expect(m.subject).toContain('Your EPmusic download links:');
    expect(m.attachments!.map((a) => a.filename)).toEqual(['EP-2026-0001.pdf', 'EP-2026-0002.pdf']);
    const prizeChoreo = all.find((p) => p.kind === 'choreography' && p.musical === 'the-prize')!;
    expect(m.text).toContain(`- Watch your choreography videos: ${choreo.playlistUrl}`);
    expect(m.text).toContain(`- Watch your choreography videos: ${prizeChoreo.playlistUrl}`);
    for (const l of links(m)) expect((await download(l.url)).status, l.label).toBe(200);
  });

  it('the orders list shows every licence number and the search finds the order by any of them; the detail has the lines', async () => {
    const { orderId, session } = await checkout(MIXED);
    await deliver(event('checkout.session.completed', session, 'evt_cart_m'));
    const oenv = { ...ENV, DB: db } as any;
    const list = await (await handleListOrders(new Request('https://x.test/api/manage/orders?q=ep-2026-0002'), oenv, { catalogue })).json() as any;
    expect(list.orders.map((o: any) => o.id)).toEqual([orderId]);
    expect(list.orders[0].licenceNumbers).toEqual(['EP-2026-0001', 'EP-2026-0002']);
    expect(list.orders[0].licenceNumber).toBe('EP-2026-0001');
    const first = await (await handleListOrders(new Request('https://x.test/api/manage/orders?q=EP-2026-0001'), oenv, { catalogue })).json() as any;
    expect(first.orders.map((o: any) => o.id)).toEqual([orderId]);
    const { order: d } = await (await handleOrderDetail(orderId, oenv, { catalogue })).json() as any;
    expect(d.lines).toEqual([
      { sku: prize.sku, name: prize.name, kind: 'package', performances: 4, perusalMusical: null, licenceNumber: 'EP-2026-0001' },
      { sku: talent.sku, name: talent.name, kind: 'package', performances: 3, perusalMusical: null, licenceNumber: 'EP-2026-0002' },
      { sku: choreo.sku, name: choreo.name, kind: 'choreography', performances: null, perusalMusical: null, licenceNumber: null },
      { sku: perusal.sku, name: perusal.name, kind: 'perusal', performances: null, perusalMusical: { slug: 'whenigrowup', title: 'When I Grow Up' }, licenceNumber: null },
    ]);
    expect(d.items.find((i: any) => i.extraFor === talent.sku)).toMatchObject({ sku: licence.sku, quantity: 1 });
    expect(d.licences.map((l: any) => l.licenceNumber).sort()).toEqual(['EP-2026-0001', 'EP-2026-0002']);
  });
});
