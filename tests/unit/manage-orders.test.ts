// C-16: the Orders API (list, filters, pages, detail) and the signed-in resend.
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { createPendingOrder, type OrderStatus } from '../../src/lib/db';
import type { ManageDeps } from '../../src/lib/manage-handler';
import { ORDERS_TEXT, stripeDashboardUrl } from '../../src/lib/manage-orders';
import type { SendLinksArgs } from '../../src/lib/resend-handler';
import { resetDb } from './helpers/d1';
import { baseEnv, call, mailbox, signIn, startHarness, type Harness } from './helpers/manage';

vi.mock('../../src/lib/catalogue', () => ({ getCatalogue: () => { throw new Error('use deps.catalogue'); } }));
const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;
const all = Object.values(catalogue.products);
const pkg = all.find((p) => p.kind === 'package')!;
const lic = all.find((p) => p.kind === 'licence')!;
const perusal = all.find((p) => p.kind === 'perusal')!;
const [talent, grow] = perusal.perusalScripts!;

let h: Harness;
beforeAll(async () => { h = await startHarness(); }, 60000);
afterAll(async () => { await h?.dispose(); });

let deps: ManageDeps & { mails: ReturnType<typeof mailbox>['mails'] };
let sent: SendLinksArgs[];
let sendFails = false;
let token: string;
beforeEach(async () => {
  await resetDb(h.db);
  for (;;) {
    const page = await h.deliverables.list({ limit: 1000 });
    if (!page.objects.length) break;
    await h.deliverables.delete(page.objects.map((o) => o.key));
  }
  sent = [];
  sendFails = false;
  const box = mailbox();
  deps = {
    fetch: box.fetch, catalogue, mails: box.mails,
    sendLinks: async (a) => { if (sendFails) throw new Error('resend down'); sent.push(a); },
  };
  vi.spyOn(console, 'log').mockImplementation(() => {});
  token = await signIn(baseEnv(h), deps);
});

const env = (over = {}) => baseEnv(h, { STRIPE_SECRET_KEY: 'sk_test_unit', ...over });
const get = (path: string, e = env()) => call(e, deps, path, { cookie: token });
const post = (path: string, body: unknown) => call(env(), deps, path, { body, cookie: token });

interface Seed { id: string; status: OrderStatus; email: string; school: string; at: string; sku?: string; licence?: string | null; musical?: string | null; pi?: string | null; invoice?: string | null }
async function seed(o: Seed) {
  const sku = o.sku ?? pkg.sku;
  await createPendingOrder(h.db, {
    id: o.id, stripeSessionId: `cs_test_${o.id}`, customerEmail: o.email, schoolName: o.school, performances: 2,
    items: [{ sku, quantity: 1, unitAmount: catalogue.products[sku].unitAmount }, ...(sku === pkg.sku ? [{ sku: lic.sku, quantity: 1, unitAmount: lic.unitAmount }] : [])],
    amountTotal: 1234, perusalMusical: o.musical ?? null,
  });
  await h.db.prepare('UPDATE orders SET status = ?, licence_number = ?, created_at = ?, stripe_payment_intent_id = ?, stripe_invoice_id = ? WHERE id = ?')
    .bind(o.status, o.licence ?? null, o.at, o.pi === undefined ? `pi_${o.id}` : o.pi, o.invoice ?? null, o.id).run();
}

async function seedMany() {
  await seed({ id: 'ord_a', status: 'fulfilled', email: 'Alice@School.test', school: 'Alpha Primary', at: '2026-11-01T00:00:00.000Z', licence: 'EP-2026-0001' });
  await seed({ id: 'ord_b', status: 'refunded', email: 'bob@school.test', school: 'Beta 100% School', at: '2026-11-02T00:00:00.000Z', licence: 'EP-2026-0002' });
  await seed({ id: 'ord_c', status: 'pending', email: 'carol@other.test', school: 'Gamma_School', at: '2026-11-03T00:00:00.000Z' });
  await seed({ id: 'ord_d', status: 'paid', email: 'dan@other.test', school: 'Delta', at: '2026-11-04T00:00:00.000Z', sku: perusal.sku, musical: talent.musical, pi: null, invoice: 'in_123' });
  await seed({ id: 'ord_e', status: 'failed', email: 'eve@school.test', school: 'Epsilon', at: '2026-11-04T00:00:00.000Z' });
  await h.db.prepare("INSERT INTO fulfilment_steps (order_id, step, completed_at) VALUES ('ord_a', 'buyer-email', '2026-11-01T00:00:05.000Z'), ('ord_a', 'owner-email', '2026-11-01T00:00:06.000Z')").run();
}

const ids = async (res: Response) => ((await res.json()) as { orders: { id: string }[] }).orders.map((o) => o.id);

describe('GET /api/manage/orders', () => {
  it('lists newest first with the summary fields, and no secrets', async () => {
    await seedMany();
    const res = await get('orders');
    expect(res.status).toBe(200);
    const j = await res.json() as any;
    expect(j.orders.map((o: any) => o.id)).toEqual(['ord_e', 'ord_d', 'ord_c', 'ord_b', 'ord_a']);
    expect(j.nextCursor).toBeNull();
    const a = j.orders.find((o: any) => o.id === 'ord_a');
    expect(a).toEqual({
      id: 'ord_a', created: '2026-11-01T00:00:00.000Z', status: 'fulfilled', customerEmail: 'Alice@School.test', school: 'Alpha Primary',
      productNames: [pkg.name, lic.name], amount: 1234, currency: 'aud', licenceNumber: 'EP-2026-0001', perusalMusical: null,
      // C-20: every licence number of the order (additive field).
      licenceNumbers: ['EP-2026-0001'],
      steps: [{ step: 'buyer-email', completedAt: '2026-11-01T00:00:05.000Z' }, { step: 'owner-email', completedAt: '2026-11-01T00:00:06.000Z' }],
      stripeDashboardUrl: 'https://dashboard.stripe.com/test/payments/pi_ord_a', canResend: true,
    });
    expect(j.orders.find((o: any) => o.id === 'ord_d')).toMatchObject({
      perusalMusical: { slug: talent.musical, title: talent.musicalTitle }, stripeDashboardUrl: 'https://dashboard.stripe.com/test/invoices/in_123',
    });
    const text = JSON.stringify(j);
    for (const secret of ['cs_test_', 'sk_test_unit', 'download-signing-key', 'manage-session-secret']) expect(text).not.toContain(secret);
  });

  it('filters by status and by email, school or licence number (case-insensitive, wildcards literal)', async () => {
    await seedMany();
    expect(await ids(await get('orders?status=paid'))).toEqual(['ord_d']);
    expect(await ids(await get('orders?status=refunded'))).toEqual(['ord_b']);
    expect(await ids(await get('orders?q=alice@school'))).toEqual(['ord_a']);
    expect(await ids(await get('orders?q=SCHOOL.TEST'))).toEqual(['ord_e', 'ord_b', 'ord_a']);
    expect(await ids(await get('orders?q=gamma'))).toEqual(['ord_c']);
    expect(await ids(await get('orders?q=ep-2026-0002'))).toEqual(['ord_b']);
    expect(await ids(await get('orders?q=ep-2026'))).toEqual([]); // licence numbers match exactly
    expect(await ids(await get(`orders?q=${encodeURIComponent('100%')}`))).toEqual(['ord_b']);
    expect(await ids(await get(`orders?q=${encodeURIComponent('%')}`))).toEqual(['ord_b']);
    expect(await ids(await get(`orders?q=${encodeURIComponent('a_p')}`))).toEqual([]); // "_" would match "Alpha Primary" as a wildcard
    expect(await ids(await get(`orders?q=${encodeURIComponent('a_s')}`))).toEqual(['ord_c']); // the literal "_" in "Gamma_School"
    expect(await ids(await get('orders?q=school&status=failed'))).toEqual(['ord_e']);
  });

  it('pages with an opaque cursor', async () => {
    await seedMany();
    const first = await (await get('orders?limit=2')).json() as any;
    expect(first.orders.map((o: any) => o.id)).toEqual(['ord_e', 'ord_d']);
    const second = await (await get(`orders?limit=2&cursor=${first.nextCursor}`)).json() as any;
    expect(second.orders.map((o: any) => o.id)).toEqual(['ord_c', 'ord_b']);
    const third = await (await get(`orders?limit=2&cursor=${second.nextCursor}`)).json() as any;
    expect(third.orders.map((o: any) => o.id)).toEqual(['ord_a']);
    expect(third.nextCursor).toBeNull();
  });

  it('refuses a bad status, cursor or query', async () => {
    expect((await get('orders?status=deleted')).status).toBe(400);
    expect((await get('orders?cursor=not-a-cursor!')).status).toBe(400);
    expect((await get(`orders?cursor=${Buffer.from('["x","bad id!"]').toString('base64url')}`)).status).toBe(400);
    expect((await get(`orders?q=${'x'.repeat(101)}`)).status).toBe(400);
  });

  it('the dashboard link is live only for a live key', () => {
    expect(stripeDashboardUrl({ stripe_payment_intent_id: 'pi_1', stripe_invoice_id: null }, 'sk_live_x')).toBe('https://dashboard.stripe.com/payments/pi_1');
    expect(stripeDashboardUrl({ stripe_payment_intent_id: 'pi_1', stripe_invoice_id: null }, 'sk_test_x')).toBe('https://dashboard.stripe.com/test/payments/pi_1');
    expect(stripeDashboardUrl({ stripe_payment_intent_id: null, stripe_invoice_id: null }, 'sk_test_x')).toBeNull();
    expect(stripeDashboardUrl({ stripe_payment_intent_id: 'pi_1/../x', stripe_invoice_id: null }, undefined)).toBeNull();
  });
});

describe('GET /api/manage/orders/<id>', () => {
  it('has the items, steps and licences', async () => {
    await seedMany();
    await h.db.prepare("INSERT INTO licences (licence_number, order_id, musical_slug, school_name, performances, issued_at, expires_at) VALUES ('EP-2026-0001', 'ord_a', 'the-prize', 'Alpha Primary', 2, '2026-11-01T00:00:00.000Z', '2028-05-01T00:00:00.000Z')").run();
    const res = await get('orders/ord_a');
    expect(res.status).toBe(200);
    const { order } = await res.json() as any;
    expect(order.items).toEqual([
      { sku: pkg.sku, name: pkg.name, kind: 'package', quantity: 1, unitAmount: pkg.unitAmount },
      { sku: lic.sku, name: lic.name, kind: 'licence', quantity: 1, unitAmount: lic.unitAmount },
    ]);
    expect(order.licences).toEqual([{ licenceNumber: 'EP-2026-0001', musical: 'the-prize', school: 'Alpha Primary', performances: 2, issuedAt: '2026-11-01T00:00:00.000Z', expiresAt: '2028-05-01T00:00:00.000Z', amends: null }]);
    expect(order.steps).toHaveLength(2);
    expect((await get('orders/ord_nope')).status).toBe(404);
    // C-17: an order without answers has none to show.
    expect(order.answers).toEqual([]);
    expect([order.contactName, order.howHeard, order.performanceDates, order.performanceVenue]).toEqual([null, null, null, null]);
  });

  it('C-17: shows the contact person, how they heard, and dates and venue as read-only lines', async () => {
    await seedMany();
    await h.db.prepare(
      `UPDATE orders SET contact_name = 'Pat Smith', how_heard = 'other', how_heard_other = 'A friend', performance_dates = '12 June', performance_venue = 'The hall',
         performance_details = 'Dates: 12 June. Venue: The hall' WHERE id = 'ord_a'`,
    ).run();
    const { order } = await (await get('orders/ord_a')).json() as any;
    expect(order.answers).toEqual([
      { label: 'Contact person', value: 'Pat Smith' },
      { label: 'How they heard about us', value: 'Other: A friend' },
      { label: 'Performance dates', value: '12 June' },
      { label: 'Performance venue', value: 'The hall' },
    ]);
    expect([order.contactName, order.howHeard, order.howHeardOther]).toEqual(['Pat Smith', 'other', 'A friend']);
  });

  it('C-17: an older order with only the combined text shows it once; the option label follows the editor\'s wording', async () => {
    await seedMany();
    await h.db.prepare("UPDATE orders SET performance_details = '3 June, hall', how_heard = 'social' WHERE id = 'ord_b'").run();
    const cat = { ...catalogue, checkoutForm: { howHeardSocial: 'Facebook or Insta' } } as Catalogue;
    const res = await call(env(), { ...deps, catalogue: cat }, 'orders/ord_b', { cookie: token });
    const { order } = await res.json() as any;
    expect(order.answers).toEqual([
      { label: 'How they heard about us', value: 'Facebook or Insta' },
      { label: 'Dates and venue', value: '3 June, hall' },
    ]);
  });
});

describe('POST /api/manage/orders/<id>/resend', () => {
  it('sends fresh links from the bucket listing to the order address, audited', async () => {
    await seedMany();
    await h.deliverables.put(`products/${pkg.sku}/The Prize - Script and Sheet Music.pdf`, new TextEncoder().encode('%PDF'));
    const res = await post('orders/ord_a/resend', {});
    expect(res.status).toBe(200);
    const j = await res.json() as any;
    expect(j).toMatchObject({ ok: true, message: ORDERS_TEXT.sent, sent: true, to: 'Alice@School.test', orderId: 'ord_a' });
    expect(j.links.map((l: any) => l.label)).toEqual(['The Prize - Script and Sheet Music.pdf']);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'Alice@School.test', requestedBy: 'elisa@example.test' });
    const audit = await h.db.prepare("SELECT email, detail FROM admin_audit WHERE action = 'order-resend'").all<{ email: string; detail: string }>();
    expect(audit.results).toEqual([{ email: 'elisa@example.test', detail: 'ord_a: sent' }]);
  });

  it('to a corrected address, validated, never saved on the order and never in the audit', async () => {
    await seedMany();
    const res = await post('orders/ord_a/resend', { to: 'new.contact@school.test' });
    expect(res.status).toBe(200);
    expect(sent[0].to).toBe('new.contact@school.test');
    expect((await h.db.prepare("SELECT customer_email FROM orders WHERE id = 'ord_a'").first<{ customer_email: string }>())!.customer_email).toBe('Alice@School.test');
    const audit = await h.db.prepare("SELECT detail FROM admin_audit WHERE action = 'order-resend'").first<{ detail: string }>();
    expect(audit!.detail).toBe('ord_a: sent to a corrected address');
    for (const bad of ['not-an-email', 'a@b', 'x@y.test, z@w.test', 5]) {
      const r = await post('orders/ord_a/resend', { to: bad });
      expect(r.status, String(bad)).toBe(400);
      expect((await r.json()).error).toBe('invalid_email');
    }
  });

  it('refunded, failed and pending orders are refused with 409; unknown orders 404', async () => {
    await seedMany();
    for (const id of ['ord_b', 'ord_c', 'ord_e']) {
      const r = await post(`orders/${id}/resend`, {});
      expect(r.status, id).toBe(409);
      expect(await r.json()).toMatchObject({ ok: false, error: 'not_paid', message: ORDERS_TEXT.notPaid });
    }
    expect((await post('orders/ord_zzz/resend', {})).status).toBe(404);
    expect(sent).toHaveLength(0);
  });

  it('a perusal order gets its one file only', async () => {
    await seedMany();
    await h.deliverables.put(`products/${perusal.sku}/${talent.file}`, new TextEncoder().encode('%PDF t'));
    await h.deliverables.put(`products/${perusal.sku}/${grow.file}`, new TextEncoder().encode('%PDF g'));
    const res = await post('orders/ord_d/resend', {});
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).links.map((l: any) => l.label)).toEqual([talent.file]);
  });

  it('a failed send is 502 with the links, so they can be sent by hand', async () => {
    await seedMany();
    sendFails = true;
    const res = await post('orders/ord_a/resend', {});
    expect(res.status).toBe(502);
    const j = await res.json() as any;
    expect(j).toMatchObject({ ok: false, error: 'send_failed', message: ORDERS_TEXT.sendFailed, sent: false });
    expect(Array.isArray(j.links)).toBe(true);
  });

  it('without the signing key it is a 500, and nothing is sent', async () => {
    await seedMany();
    const r = await call(env({ DOWNLOAD_SIGNING_KEY: undefined }), deps, 'orders/ord_a/resend', { body: {}, cookie: token });
    expect(r.status).toBe(500);
    expect((await r.json()).error).toBe('not_configured');
    expect(sent).toHaveLength(0);
  });
});
