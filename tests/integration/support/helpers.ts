import { readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import Stripe from 'stripe';
import { inject } from 'vitest';
import type { RecordedEmail } from './mock-server';

export const stack = () => inject('stack');
export const isMock = () => stack().target === 'mock';

let counter = 0;
/** Unique, readable values so tests never see each other's data. */
export const uniq = (p: string) => `${p}${Date.now().toString(36)}${(counter++).toString(36)}`;
/** Each call gets its own client IP (the Worker's rate limits key on cf-connecting-ip). */
export const freshIp = () => `10.${Math.floor(counter / 250) % 250}.${counter++ % 250}.${Math.floor(Math.random() * 250)}`;

// ---------------------------------------------------------------- mock control

const mockUrl = (p: string) => `${stack().mockOrigin}${p}`;
export async function mockGet<T = any>(path: string): Promise<T> { return (await fetch(mockUrl(path))).json() as Promise<T>; }
export async function mockPost(path: string, body: unknown = {}) {
  await fetch(mockUrl(path), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
}
export const mockEmails = async (): Promise<RecordedEmail[]> => (await mockGet('/__mock/emails')).emails;
export const mockFailedEmailAttempts = async (): Promise<{ to: string; status: number }[]> => (await mockGet('/__mock/emails')).failedAttempts;
export const mockStripeRequests = () => mockGet<any[]>('/__mock/requests?service=stripe');
export const mockStripe = () => mockGet<any>('/__mock/stripe');
export const mockIssues = async (): Promise<any[]> => (await mockGet('/__mock/github')).issues;

/** Emails sent to one address, optionally only those whose subject or text contains `needle`. */
export async function emailsTo(to: string, needle?: string): Promise<RecordedEmail[]> {
  return (await mockEmails()).filter((e) => e.to === to && (!needle || e.subject.includes(needle) || e.text.includes(needle)));
}

// ---------------------------------------------------------------- HTTP to the Worker

export const worker = (path: string, init?: RequestInit) => fetch(`${stack().main.url}${path}`, { redirect: 'manual', ...init });

export const json = (body: unknown): RequestInit => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

/** The answers the buy page always sends (C-17): who is buying, where the links go, how they heard. Tests override any of them. */
export const buyerAnswers = (over: Record<string, unknown> = {}) => ({
  school: uniq('School '), contactName: 'Pat Teacher', email: `${uniq('buyer')}@school.test`, state: 'vic', howHeard: 'google', ...over,
});

/** POST /api/checkout (with default answers unless the body has its own). Returns the Stripe session id (the mock's) and the Worker's response. */
export async function startCheckout(body: Record<string, unknown>) {
  const res = await worker('/api/checkout', json({ ...buyerAnswers(), ...body }));
  const text = await res.text();
  if (res.status !== 200) return { res, text, session: undefined as any, url: undefined as string | undefined };
  const { url } = JSON.parse(text) as { url: string };
  const sessionId = /(cs_test_[A-Za-z0-9]+)/.exec(url)?.[1];
  if (isMock()) {
    const session = (await mockStripe()).sessions.find((s: any) => s.id === sessionId);
    return { res, text, session, url };
  }
  return { res, text, session: { id: sessionId } as any, url };
}

// ---------------------------------------------------------------- webhooks

const signer = new Stripe('sk_test_signer');
let evtCounter = 0;
export const eventId = () => `evt_test_${Date.now().toString(36)}${(evtCounter++).toString(36)}`;

export function makeEvent(type: string, object: unknown, id = eventId()) {
  return { id, object: 'event', api_version: '2025-01-01', created: Math.floor(Date.now() / 1000), livemode: false, type, data: { object }, pending_webhooks: 1, request: { id: null, idempotency_key: null } };
}

/** POST a signed event to a Worker. `secret` defaults to the suite's webhook secret. */
export async function postWebhook(event: unknown, opts: { secret?: string; base?: string; payload?: string } = {}) {
  const payload = opts.payload ?? JSON.stringify(event);
  const header = signer.webhooks.generateTestHeaderString({ payload, secret: opts.secret ?? stack().secrets.stripeWebhook });
  return fetch(`${opts.base ?? stack().main.url}/api/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': header }, body: payload });
}

export interface PaidOptions {
  email: string; school: string;
  /** Sessions made before C-17 asked for the school and the dates and venue as Stripe custom fields. */
  legacyFields?: boolean; datesAndVenue?: string; licenceNumberField?: string;
  discountCents?: number; promotionCodeId?: string; paymentIntent?: string;
}

/** The session object Stripe would send when the buyer has paid, built from the session the mock stored. */
export function paidSession(session: any, o: PaidOptions) {
  const { _params, ...rest } = session;
  // C-17: the school and the dates and venue travel in the session metadata; only the optional licence number is still a Stripe field.
  const fields: { key: string; type: string; text: { value: string } }[] = o.legacyFields ? [{ key: 'schoolname', type: 'text', text: { value: o.school } }] : [];
  if (o.datesAndVenue) fields.push({ key: 'datesandvenue', type: 'text', text: { value: o.datesAndVenue } });
  if (o.licenceNumberField) fields.push({ key: 'licencenumber', type: 'text', text: { value: o.licenceNumberField } });
  const discount = o.discountCents ?? 0;
  return {
    ...rest, payment_status: 'paid', status: 'complete', amount_total: session.amount_total - discount,
    customer_details: { email: o.email, name: o.school }, custom_fields: fields,
    payment_intent: o.paymentIntent ?? `pi_test_${uniq('')}`,
    total_details: { amount_discount: discount, amount_tax: 0 },
    discounts: o.promotionCodeId ? [{ coupon: null, promotion_code: o.promotionCodeId }] : [],
  };
}

export const completedEvent = (session: any, o: PaidOptions, id?: string) => makeEvent('checkout.session.completed', paidSession(session, o), id);

// ---------------------------------------------------------------- the D1 database (read-only oracle)

function dbPath(persist: string): string {
  const dir = join(persist, 'v3/d1/miniflare-D1DatabaseObject');
  const f = readdirSync(dir).find((n) => n.endsWith('.sqlite'));
  if (!f) throw new Error(`no D1 sqlite file in ${dir}`);
  return join(dir, f);
}

/** Read-only query against the main Worker's local D1. Never writes. */
export function sql<T = any>(query: string, ...params: (string | number | null)[]): T[] {
  const db = new DatabaseSync(dbPath(stack().main.persist), { readOnly: true });
  try { return db.prepare(query).all(...params) as T[]; } finally { db.close(); }
}
export const orderBySession = (sessionId: string) => sql('SELECT * FROM orders WHERE stripe_session_id = ?', sessionId)[0];
export const licenceFor = (orderId: string) => sql('SELECT * FROM licences WHERE order_id = ?', orderId);

// ---------------------------------------------------------------- email content

export interface MailLinkRef { label: string; url: string }
/** "- label: url" lines of a buyer email's text body that point at /dl/. */
export function downloadLinks(email: { text: string }): MailLinkRef[] {
  return [...email.text.matchAll(/^- (.+?): (https?:\/\/\S+\/dl\/\S+)$/gm)].map((m) => ({ label: m[1], url: m[2] }));
}
export const licenceNumberIn = (text: string) => /Licence number: (EP-\d{4}-\d{4})/.exec(text)?.[1] ?? null;
export const tokenOf = (url: string) => url.slice(url.lastIndexOf('/dl/') + 4);

// ---------------------------------------------------------------- whole purchases

export const skuOf = (kind: string, pick?: (s: ReturnType<typeof stack>['skus'][number]) => boolean) => {
  const s = stack().skus.find((x) => x.kind === kind && (!pick || pick(x)));
  if (!s) throw new Error(`no ${kind} sku`);
  return s;
};

export interface Bought {
  sku: string; session: any; event: any; email: string; school: string;
  webhook: Response; order: any; buyerEmail?: RecordedEmail; ownerEmail?: RecordedEmail;
}

/** Checkout through POST /api/checkout, then the signed checkout.session.completed webhook. */
export async function buy(input: Record<string, unknown>, paid: Partial<PaidOptions> = {}): Promise<Bought> {
  const email = paid.email ?? (input.email as string | undefined) ?? `${uniq('buyer')}@school.test`;
  const school = paid.school ?? (input.school as string | undefined) ?? uniq('School ');
  const co = await startCheckout({ ...input, school, email });
  if (co.res.status !== 200) throw new Error(`checkout failed: ${co.res.status} ${co.text}`);
  const event = completedEvent(co.session, { ...paid, email, school });
  const webhook = await postWebhook(event);
  const order = orderBySession(co.session.id);
  const buyerEmail = (await emailsTo(email))[0];
  const ownerEmail = order ? (await emailsTo(stack().secrets.ownerEmail)).find((e) => e.subject.includes(order.id)) : undefined;
  return { sku: String(input.sku), session: co.session, event, email, school, webhook, order, buyerEmail, ownerEmail };
}

/** exp (unix seconds) from a link token (payload bytes 1..4). */
export function tokenExpiry(token: string): number {
  const payload = token.split('.')[0].replace(/-/g, '+').replace(/_/g, '/');
  return Buffer.from(payload, 'base64').readUInt32BE(1);
}
