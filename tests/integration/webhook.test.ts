// Webhook behaviour on the running Worker: signatures, replay, concurrency, retry after a failed email.
import { describe, expect, it } from 'vitest';
import {
  buy, completedEvent, downloadLinks, emailsTo, isMock, licenceFor, makeEvent, mockFailedEmailAttempts, mockPost, orderBySession,
  paidSession, postWebhook, skuOf, sql, stack, startCheckout, uniq,
} from './support/helpers';

const pkg = () => skuOf('package');

describe('webhook signature and mode', () => {
  it('rejects a bad signature and an unsigned body without touching the order', async () => {
    const co = await startCheckout({ sku: pkg().sku });
    const event = completedEvent(co.session, { email: `${uniq('x')}@school.test`, school: 'Nope' });
    expect((await postWebhook(event, { secret: 'whsec_wrong' })).status).toBe(400);
    const unsigned = await fetch(`${stack().main.url}/api/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(event) });
    expect(unsigned.status).toBe(400);
    expect(orderBySession(co.session.id).status).toBe('pending');
    expect(sql('SELECT 1 FROM processed_events WHERE event_id = ?', event.id)).toHaveLength(0);
  });

  it('refuses a live-mode event on a test-mode Worker and leaves the order alone', async () => {
    const co = await startCheckout({ sku: pkg().sku });
    const event = { ...completedEvent(co.session, { email: `${uniq('x')}@school.test`, school: 'Live' }), livemode: true };
    expect((await postWebhook(event)).status).toBe(500);
    expect(orderBySession(co.session.id).status).toBe('pending');
  });
});

describe('webhook replay', () => {
  it('the same event posted twice gives one licence and one set of emails', async () => {
    const b = await buy({ sku: pkg().sku });
    expect(b.webhook.status).toBe(200);
    const again = await postWebhook(b.event);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ received: true, duplicate: true });
    expect(licenceFor(b.order.id)).toHaveLength(1);
    expect(await emailsTo(b.email)).toHaveLength(1);
    expect((await emailsTo(stack().secrets.ownerEmail)).filter((e) => e.subject.includes(b.order.id))).toHaveLength(1);
    expect(sql('SELECT COUNT(*) n FROM processed_events WHERE event_id = ?', b.event.id)[0].n).toBe(1);
    expect(sql('SELECT status FROM orders WHERE id = ?', b.order.id)[0].status).toBe('fulfilled');
  });

  it('a second event id for the same paid session (Stripe sends two kinds) fulfils nothing twice', async () => {
    const b = await buy({ sku: pkg().sku });
    const second = makeEvent('checkout.session.async_payment_succeeded', paidSession(b.session, { email: b.email, school: b.school }));
    expect((await postWebhook(second)).status).toBe(200);
    expect(licenceFor(b.order.id)).toHaveLength(1);
    expect(await emailsTo(b.email)).toHaveLength(1);
  });

  it('two concurrent deliveries of one event give the same result as one', async () => {
    const co = await startCheckout({ sku: pkg().sku });
    const email = `${uniq('conc')}@school.test`;
    const event = completedEvent(co.session, { email, school: uniq('Concurrent ') });
    const results = await Promise.all([postWebhook(event), postWebhook(event)]);
    const statuses = results.map((r) => r.status).sort();
    // One wins; the other sees "duplicate" (200) or "in progress" (409, Stripe will retry).
    expect(statuses[0]).toBe(200);
    expect([200, 409]).toContain(statuses[1]);
    if (statuses[1] === 409) expect((await postWebhook(event)).status).toBe(200);
    const order = orderBySession(co.session.id);
    expect(order.status).toBe('fulfilled');
    expect(licenceFor(order.id)).toHaveLength(1);
    expect(await emailsTo(email)).toHaveLength(1);
    expect((await emailsTo(stack().secrets.ownerEmail)).filter((e) => e.subject.includes(order.id))).toHaveLength(1);
  });

  it('two concurrent events with different ids for one session issue one licence and one set of emails', async () => {
    const co = await startCheckout({ sku: pkg().sku });
    const email = `${uniq('conc2')}@school.test`;
    const paid = { email, school: uniq('Concurrent ') };
    const events = [completedEvent(co.session, paid), makeEvent('checkout.session.async_payment_succeeded', paidSession(co.session, paid))];
    const statuses = (await Promise.all(events.map((e) => postWebhook(e)))).map((r) => r.status);
    expect(statuses).toContain(200);
    for (const [i, s] of statuses.entries()) if (s === 409) expect((await postWebhook(events[i])).status).toBe(200);
    const order = orderBySession(co.session.id);
    expect(order.status).toBe('fulfilled');
    expect(licenceFor(order.id)).toHaveLength(1);
    expect(await emailsTo(email)).toHaveLength(1);
  });
});

describe('abandoned checkout (C-12)', () => {
  const expiredEvent = (session: any, id?: string) =>
    makeEvent('checkout.session.expired', { ...session, _params: undefined, status: 'expired', payment_status: 'unpaid' }, id);

  it('checkout.session.expired marks the pending order failed; a replay and a paid order are left alone', async () => {
    if (!isMock()) return; // a real session only expires after 24 h (or by hand)
    const abandoned = await startCheckout({ sku: pkg().sku });
    expect(orderBySession(abandoned.session.id).status).toBe('pending');
    const event = expiredEvent(abandoned.session);
    expect((await postWebhook(event)).status).toBe(200);
    expect(orderBySession(abandoned.session.id).status).toBe('failed');
    const replay = await postWebhook(event);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({ received: true, duplicate: true });
    expect(orderBySession(abandoned.session.id).status).toBe('failed');
    expect(licenceFor(orderBySession(abandoned.session.id).id)).toHaveLength(0);

    // A paid order is never moved by an expiry event.
    const b = await buy({ sku: pkg().sku });
    expect((await postWebhook(expiredEvent(b.session))).status).toBe(200);
    expect(sql('SELECT status FROM orders WHERE id = ?', b.order.id)[0].status).toBe('fulfilled');
    expect(licenceFor(b.order.id)).toHaveLength(1);

    // A session we never created is acknowledged and writes nothing.
    const before = sql('SELECT COUNT(*) n FROM orders')[0].n;
    expect((await postWebhook(makeEvent('checkout.session.expired', { id: 'cs_test_unknown_c12', object: 'checkout.session', metadata: {}, status: 'expired' }))).status).toBe(200);
    expect(sql('SELECT COUNT(*) n FROM orders')[0].n).toBe(before);
  });
});

describe('retry after a failure', () => {
  it('owner email fails once: 500, then the retry gives 200 and the buyer is not emailed twice', async () => {
    if (!isMock()) return;
    const co = await startCheckout({ sku: pkg().sku });
    const email = `${uniq('retry')}@school.test`;
    const event = completedEvent(co.session, { email, school: uniq('Retry ') });
    const owner = stack().secrets.ownerEmail;
    const failedBefore = (await mockFailedEmailAttempts()).length;
    const ownerBefore = (await emailsTo(owner)).length;
    await mockPost('/__mock/resend-fail', { to: owner, times: 1, status: 500 });

    const first = await postWebhook(event);
    expect(first.status).toBe(500);
    expect((await mockFailedEmailAttempts()).length).toBe(failedBefore + 1);
    let order = orderBySession(co.session.id);
    expect(order.status).toBe('paid'); // not fulfilled yet
    expect(sql('SELECT 1 FROM processed_events WHERE event_id = ?', event.id)).toHaveLength(0); // claim released for the retry
    expect(await emailsTo(email)).toHaveLength(1); // buyer email already went out
    expect(await emailsTo(owner)).toHaveLength(ownerBefore);

    const retry = await postWebhook(event);
    expect(retry.status).toBe(200);
    order = orderBySession(co.session.id);
    expect(order.status).toBe('fulfilled');
    expect(await emailsTo(email)).toHaveLength(1); // still one
    expect((await emailsTo(owner)).filter((e) => e.subject.includes(order.id))).toHaveLength(1);
    expect(licenceFor(order.id)).toHaveLength(1);
    // The links in the one buyer email are the ones the first (failed) run signed or the retry re-signed; both work.
    expect(downloadLinks((await emailsTo(email))[0]).length).toBeGreaterThan(0);
  });
});
