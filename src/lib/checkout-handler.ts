// HTTP layer for /api/checkout, separated from the route so tests can pass an
// env and a fake fetch. The route supplies the real Worker env.
import type Stripe from 'stripe';
import { getCatalogue, type Catalogue } from './catalogue';
import { assertKeyAllowed, buildCheckout, CheckoutFieldErrors, CheckoutInputError } from './checkout';
import { createPendingOrder, type D1Database } from './db';
import { createStripe } from './test-overrides';

export interface CheckoutEnv {
  DB: D1Database;
  STRIPE_SECRET_KEY?: string;
  STRIPE_LIVE_ALLOWED?: string;
  SITE_URL?: string;
  /** Test-only, honoured for sk_test_ keys (see test-overrides.ts). */
  STRIPE_API_BASE?: string;
}

export interface CheckoutDeps {
  catalogue?: Catalogue;
  /** Fetch used for Stripe HTTP. Tests inject a mock. */
  fetch?: typeof fetch;
}

const text = (body: string, status: number, headers: Record<string, string> = {}) =>
  new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8', ...headers } });

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const type = request.headers.get('content-type') ?? '';
  try {
    if (type.includes('application/json')) {
      const j = await request.json();
      return j && typeof j === 'object' && !Array.isArray(j) ? (j as Record<string, unknown>) : {};
    }
    const fd = await request.formData();
    const o: Record<string, unknown> = {};
    for (const [k, v] of fd.entries()) if (typeof v === 'string') o[k] = v;
    return o;
  } catch {
    throw new CheckoutInputError('Could not read the request.');
  }
}

export async function handleCheckout(request: Request, env: CheckoutEnv, deps: CheckoutDeps = {}): Promise<Response> {
  if (request.method !== 'POST') return text('Method not allowed', 405, { allow: 'POST' });

  let key: string;
  try {
    key = assertKeyAllowed(env.STRIPE_SECRET_KEY, env.STRIPE_LIVE_ALLOWED);
  } catch (e) {
    console.error('[checkout]', (e as Error).message);
    return text('Checkout is not available right now.', 500);
  }

  // JSON in, or a script asking for JSON back (the buy page posts the form and sends `accept: application/json`).
  const wantsJson = (request.headers.get('content-type') ?? '').includes('application/json')
    || (request.headers.get('accept') ?? '').includes('application/json');
  const catalogue = deps.catalogue ?? getCatalogue();
  try {
    const orderId = crypto.randomUUID();
    const siteUrl = env.SITE_URL || new URL(request.url).origin;
    const built = buildCheckout(await readBody(request), catalogue, { siteUrl, orderId });

    const stripe = createStripe(key, env, deps.fetch);
    const session = await stripe.checkout.sessions.create(
      built.params as unknown as Stripe.Checkout.SessionCreateParams,
    );
    if (!session.url) throw new Error('Stripe returned no session URL');

    try {
      // C-17: the answers are known now; the webhook writes the same values again from the session metadata.
      const a = built.answers;
      await createPendingOrder(env.DB, {
        id: orderId,
        stripeSessionId: session.id,
        customerEmail: a.email,
        schoolName: a.school,
        contactName: a.contactName,
        howHeard: a.howHeard,
        state: a.state,
        howHeardOther: a.howHeardOther,
        performanceDates: a.performanceDates,
        performanceVenue: a.performanceVenue,
        performanceDetails: built.performanceDetails,
        performances: built.performances,
        items: built.items,
        amountTotal: built.amountTotal,
        currency: catalogue.currency,
        perusalMusical: built.perusalMusical ?? null,
      });
    } catch (e) {
      // The session exists; the webhook can rebuild the order from its metadata.
      console.error('[checkout] pending order insert failed', session.id, (e as Error).message);
    }

    return wantsJson
      ? new Response(JSON.stringify({ url: session.url }), { headers: { 'content-type': 'application/json' } })
      : new Response(null, { status: 303, headers: { location: session.url } });
  } catch (e) {
    // C-17: a message per field. JSON callers (the buy page script) get them by field name; others get one line each.
    if (e instanceof CheckoutFieldErrors) {
      return wantsJson
        ? new Response(JSON.stringify({ error: e.message, errors: e.errors, ...(e.codes ? { codes: e.codes } : {}) }), { status: 400, headers: { 'content-type': 'application/json' } })
        : text(e.message, 400);
    }
    if (e instanceof CheckoutInputError) return text(e.message, 400);
    console.error('[checkout] failed', (e as Error).message);
    return text('Checkout is not available right now.', 500);
  }
}
