// C-20: carts through the built Worker on the mock stack: one Checkout Session (or one invoice request) for several
// products, a licence per package, every link, one buyer email and one owner email, tampering and replays.
import { describe, expect, it } from 'vitest';
import {
  completedEvent, downloadLinks, emailsTo, freshIp, isMock, licenceFor, makeEvent, mockStripe, orderBySession, postWebhook,
  skuOf, sql, stack, startCheckout, uniq,
} from './support/helpers';

const pkgFor = (title: string) => skuOf('package', (s) => s.musicalTitle === title);
const choreoFor = (title: string) => skuOf('choreography', (s) => s.musicalTitle === title);

/** The owner's scenario: the packages of two musicals (different performances), a choreography, a perusal for a third musical. */
function mixedCart() {
  const prize = pkgFor('The Prize');
  const talent = pkgFor('The Talent Show');
  const choreo = choreoFor("It's A Jungle Out There");
  const perusal = skuOf('perusal');
  const when = perusal.perusalScripts!.find((e) => e.musical === 'whenigrowup')!;
  return {
    prize, talent, choreo, perusal, when,
    items: [{ sku: prize.sku, performances: 4 }, { sku: talent.sku, performances: 3 }, { sku: choreo.sku }, { sku: perusal.sku, musical: when.musical }],
  };
}

const ownerMailFor = async (orderId: string) => (await emailsTo(stack().secrets.ownerEmail)).filter((e) => e.subject.includes(orderId));

/** Checks one buyer email of the mixed cart: two licences attached, every product's section and links, and that each link downloads. */
async function checkMixedEmail(email: string, orderId: string, c: ReturnType<typeof mixedCart>) {
  const buyer = (await emailsTo(email)).filter((e) => e.subject.startsWith('Your EPmusic order'));
  expect(buyer).toHaveLength(1);
  const mail = buyer[0];
  const lic = licenceFor(orderId);
  expect(lic.map((l: any) => [l.musical_slug, l.performances]).sort()).toEqual([['the-prize', 4], ['the-talent-show', 3]]);
  const numbers = lic.map((l: any) => l.licence_number);
  expect(new Set(numbers).size).toBe(2);
  for (const n of numbers) expect(n).toMatch(/^EP-\d{4}-\d{4}$/);
  const licences = mail.attachments.filter((a: any) => !a.filename.startsWith('EPmusic-receipt-'));
  expect(mail.attachments.at(-1)!.filename).toMatch(/^EPmusic-receipt-/);
  expect(licences.map((a: any) => a.filename).sort()).toEqual(numbers.map((n: string) => `${n}.pdf`).sort());
  for (const a of mail.attachments) expect(Buffer.from(a.content, 'base64').subarray(0, 5).toString()).toBe('%PDF-');
  for (const s of [c.prize.name, c.talent.name, c.choreo.name, c.perusal.name, 'Performances: 4', 'Performances: 3', `Perusal script for: ${c.when.musicalTitle}`, 'credit code is PERUSAL-'])
    expect(mail.text, s).toContain(s);
  const links = downloadLinks(mail);
  const labels = links.map((l) => l.label);
  for (const n of numbers) expect(labels).toContain(`${n}.pdf`);
  expect(labels).toContain(c.when.file);
  expect(labels).not.toContain(c.perusal.perusalScripts!.find((e) => e.musical !== c.when.musical)!.file);
  for (const l of links) {
    const res = await fetch(l.url);
    expect(res.status, l.label).toBe(200);
    expect(res.headers.get('content-disposition')).toContain('attachment');
    await res.arrayBuffer();
  }
  // Exactly one owner email, naming every line and both licence numbers.
  const owner = await ownerMailFor(orderId);
  expect(owner).toHaveLength(1);
  for (const s of [c.prize.name, c.talent.name, c.choreo.name, c.perusal.name, ...numbers]) expect(owner[0].text, s).toContain(s);
  expect(owner[0].text).toMatch(/Choreography playlist: https:\/\/www\.youtube\.com\/playlist\?list=/);
  expect(mail.text).toMatch(/- Watch your choreography videos: https:\/\/www\.youtube\.com\/playlist\?list=/);
  return { mail, links, numbers };
}

describe('a cart paid by card', () => {
  it('two packages, a choreography and a perusal: two licences, two PDFs, all links, playlist, credit code, one email each', async () => {
    if (!isMock()) return;
    const c = mixedCart();
    const email = `${uniq('cart')}@school.test`;
    const school = uniq('Cart School ');
    const co = await startCheckout({ email, school, items: c.items });
    expect(co.res.status, co.text).toBe(200);
    // One session, priced from the catalogue: a line per product plus one extra line per package with extras.
    const p = co.session._params;
    expect(p.line_items.map((l: any) => [l.price_data.product_data.name, Number(l.quantity)])).toEqual([
      [c.prize.name, 1], ['Additional Performing Rights Licence', 2], [c.talent.name, 1], ['Additional Performing Rights Licence', 1],
      [c.choreo.name, 1], [c.perusal.name, 1],
    ]);
    const extra = skuOf('licence').unitAmount;
    expect(co.session.amount_total).toBe(c.prize.unitAmount + c.talent.unitAmount + c.choreo.unitAmount + c.perusal.unitAmount + 3 * extra);
    expect(p.metadata).toMatchObject({ items: '4', item_1: `${c.prize.sku}|4|`, item_4: `${c.perusal.sku}||whenigrowup` });
    expect(p.cancel_url).toMatch(/\/shopprimaryschoolmusicals\/$/);
    expect(p.customer_email).toBe(email);

    const event = completedEvent(co.session, { email, school });
    expect((await postWebhook(event)).status).toBe(200);
    const order = orderBySession(co.session.id);
    expect(order).toMatchObject({ status: 'fulfilled', school_name: school, customer_email: email });
    const { numbers } = await checkMixedEmail(email, order.id, c);
    expect(numbers).toContain(order.licence_number);
    const promos = (await mockStripe()).promotionCodes.filter((x: any) => x.metadata?.orderId === order.id);
    expect(promos).toHaveLength(1);

    // A replayed webhook sends nothing more and issues no other licence.
    expect((await postWebhook(event)).status).toBe(200);
    expect(await (await postWebhook(makeEvent('checkout.session.completed', event.data.object))).json()).toEqual({ received: true });
    expect((await emailsTo(email)).filter((e) => e.subject.startsWith('Your EPmusic order'))).toHaveLength(1);
    expect(await ownerMailFor(order.id)).toHaveLength(1);
    expect(licenceFor(order.id)).toHaveLength(2);

    // A full refund refuses every link of the order.
    const mail = (await emailsTo(email))[0];
    const charge = { id: `ch_${uniq('')}`, object: 'charge', payment_intent: (event.data.object as any).payment_intent, amount: order.amount_total, amount_refunded: order.amount_total, refunded: true };
    expect((await postWebhook(makeEvent('charge.refunded', charge))).status).toBe(200);
    for (const l of downloadLinks(mail)) expect((await fetch(l.url)).status, l.label).toBe(410);
  });

  it('a tampered cart is refused with field errors before Stripe, and the extra licence cannot be added', async () => {
    if (!isMock()) return;
    const c = mixedCart();
    const before = (await mockStripe()).sessions.length;
    const bad = await startCheckout({ items: [{ sku: c.talent.sku, performances: 7 }, { sku: c.perusal.sku, musical: 'the-talent-show' }, { sku: skuOf('licence').sku }, { sku: c.prize.sku, price: 1 }, { sku: c.prize.sku }] });
    expect(bad.res.status).toBe(400);
    const j = JSON.parse(bad.text);
    expect(j.codes).toEqual({ 'items.0.performances': 'performances', 'items.2': 'not_in_cart', 'items.4': 'duplicate' });
    const per = JSON.parse((await startCheckout({ items: [{ sku: c.talent.sku }, { sku: c.perusal.sku, musical: 'the-talent-show' }] })).text);
    expect(per.codes).toEqual({ 'items.1': 'perusal_with_package' });
    const many = JSON.parse((await startCheckout({ items: Array.from({ length: 9 }, () => ({ sku: c.prize.sku })) })).text);
    expect(many.codes).toEqual({ items: 'too_many' });
    expect((await mockStripe()).sessions.length).toBe(before);
  });

  it('a webhook for a cart session whose metadata was tampered with is refused, and nothing is sent', async () => {
    if (!isMock()) return;
    const c = mixedCart();
    const email = `${uniq('cartt')}@school.test`;
    const co = await startCheckout({ email, items: c.items });
    // The signed event names a cart the catalogue would never sell (a perusal with its own package) and no order row matches.
    const s = { ...co.session, id: `cs_test_${uniq('x')}`, metadata: { ...co.session.metadata, orderId: crypto.randomUUID(), item_4: `${c.perusal.sku}||the-talent-show` } };
    expect((await postWebhook(completedEvent(s, { email, school: 'X' }))).status).toBe(500);
    expect(await emailsTo(email)).toHaveLength(0);
  });
});

describe('the same cart as a bank-transfer invoice request', () => {
  it('one draft invoice with a line per product plus the extras; "Mark as paid" fulfils every line', async () => {
    if (!isMock()) return;
    const c = mixedCart();
    const email = `${uniq('cartinv')}@school.test`;
    const school = uniq('Cart Invoice School ');
    const body = { school, contactName: 'Pat Teacher', email, state: 'vic', howHeard: 'email', 'cf-turnstile-response': 'XXXX.DUMMY.TOKEN.XXXX', items: c.items };
    const res = await fetch(`${stack().main.url}/api/invoice-request`, {
      method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() }, body: JSON.stringify(body),
    });
    expect(res.status, await res.clone().text()).toBe(200);
    const stripe = await mockStripe();
    const customer = stripe.customers.find((x: any) => x.email === email);
    const invoice = stripe.invoices.find((i: any) => i.customer === customer?.id);
    expect(invoice).toMatchObject({ status: 'draft', collection_method: 'send_invoice' });
    expect(invoice.metadata).toMatchObject({ source: 'invoice-request', payment: 'bank', items: '4' });
    const lines = stripe.invoiceItems.filter((i: any) => i.invoice === invoice.id);
    expect(lines.map((i: any) => [i.description, Number(i.quantity)])).toEqual([
      // C-20/C-21: an extra-performance line names its package's musical, a perusal line its musical (the item's description).
      [c.prize.name, 1], ['Additional Performing Rights Licence (The Prize)', 2], [c.talent.name, 1], ['Additional Performing Rights Licence (The Talent Show)', 1],
      [c.choreo.name, 1], [`${c.perusal.name} (When I Grow Up)`, 1],
    ]);
    const order = sql('SELECT * FROM orders WHERE stripe_invoice_id = ?', invoice.id)[0];
    expect(order).toMatchObject({ status: 'pending', perusal_musical: 'whenigrowup' });
    const ownerReq = (await emailsTo(stack().secrets.ownerEmail, school)).find((e) => e.subject.startsWith('Invoice request'))!;
    for (const s of [c.prize.name, c.talent.name, `${c.perusal.name} (When I Grow Up)`, 'Performances: 4', 'Performances: 3']) expect(ownerReq.text, s).toContain(s);

    const paid = { ...invoice, status: 'paid', amount_paid: 0, amount_paid_off_stripe: order.amount_total, total: order.amount_total, currency: 'aud', customer_email: email, payments: { data: [] } };
    const evt = makeEvent('invoice.paid', paid);
    expect((await postWebhook(evt)).status).toBe(200);
    expect(sql('SELECT status FROM orders WHERE id = ?', order.id)[0].status).toBe('fulfilled');
    await checkMixedEmail(email, order.id, c);
    expect((await postWebhook(makeEvent('invoice.paid', paid))).status).toBe(200);
    expect((await emailsTo(email)).filter((e) => e.subject.startsWith('Your EPmusic order'))).toHaveLength(1);
  });
});
