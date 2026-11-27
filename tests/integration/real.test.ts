// Runs ONLY with INTEGRATION_TARGET=real (C-11), against real Stripe TEST mode and real Resend. See README.md.
// The mock-based files (everything else in this folder) are excluded in that mode, because they fabricate
// Stripe objects and read the mock's recorded emails.
import Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import { json, mockStripeRequests, sql, stack, startCheckout, worker } from './support/helpers';

const key = process.env.STRIPE_SECRET_KEY ?? '';
const real = () => stack().target === 'real';

describe.skipIf(process.env.INTEGRATION_TARGET !== 'real')('real Stripe test mode', () => {
  it('uses a test-mode key (the suite never runs against live keys)', () => {
    expect(key.startsWith('sk_test_')).toBe(true);
    expect(real()).toBe(true);
  });

  it('every SKU: /api/checkout creates a real Checkout Session with catalogue prices', async () => {
    const stripe = new Stripe(key);
    for (const sku of stack().skus) {
      const co = await startCheckout({ sku: sku.sku, ...(sku.perusalScripts ? { musical: sku.perusalScripts[0].musical } : {}) });
      expect(co.res.status, sku.sku).toBe(200);
      expect(co.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
      const s = await stripe.checkout.sessions.retrieve(co.session.id, { expand: ['line_items'] });
      expect(s.livemode).toBe(false);
      expect(s.amount_total).toBe(sku.unitAmount);
      expect(s.metadata).toMatchObject({ sku: sku.sku });
      expect(s.line_items?.data[0].description).toBe(sku.name);
      expect(sql('SELECT status, amount_total FROM orders WHERE stripe_session_id = ?', s.id)).toEqual([{ status: 'pending', amount_total: sku.unitAmount }]);
    }
  });

  it('a live-looking key is refused by the restricted Worker and Stripe is not contacted', async () => {
    const res = await fetch(`${stack().restricted.url}/api/checkout`, { method: 'POST', ...json({ sku: stack().skus[0].sku }) });
    expect(res.status).toBe(500);
    expect((await mockStripeRequests()).length).toBe(0);
  });

  // Needs a human or the Stripe CLI: pay the session above with test card 4242 4242 4242 4242 (the webhook must
  // reach this Worker through `stripe listen --forward-to <main url>/api/webhook`, with its signing secret as
  // STRIPE_WEBHOOK_SECRET). Set INTEGRATION_PAID_SESSION=cs_test_... to assert fulfilment of that session.
  it.skipIf(!process.env.INTEGRATION_PAID_SESSION)('a session paid in Stripe test mode is fulfilled through the forwarded webhook', async () => {
    const id = process.env.INTEGRATION_PAID_SESSION!;
    const deadline = Date.now() + 60_000;
    let status = '';
    while (Date.now() < deadline) {
      status = (sql('SELECT status FROM orders WHERE stripe_session_id = ?', id)[0] as { status?: string } | undefined)?.status ?? '';
      if (status === 'fulfilled') break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    expect(status).toBe('fulfilled');
  });
});

void worker;
