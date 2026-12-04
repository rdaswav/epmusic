// Orders API for the client's administration (C-16). Read-only views of D1 plus one action, resend
// links, which is the same code as POST /api/admin/resend (resendOrderLinks). No refunds here: those
// stay in the Stripe dashboard, linked from each order. Never returns secrets, tokens or R2 keys of
// other orders; the buyer's address is shown because the signed-in admin owns the business.
import { getCatalogue, type Catalogue } from './catalogue';
import { getOrderById, type OrderItem, type OrderRow, type OrderStatus } from './db';
import { audit, EMAIL_RE, fail, json, readJson, type AdminEnv } from './admin-auth';
import { perusalEntry } from './links';
import { mainProduct, resendOrderLinks, type ResendEnv, type SendLinksArgs } from './resend-handler';
import { orderJobLines } from './fulfilment';
import { b64urlDecode, b64urlEncode } from './links';
import { EMAIL_TEXT } from './email';
import { formText, howHeardText, isState, stateOptionLabel } from './checkout-form';

export const ORDERS_PAGE = 100;
const STATUSES: readonly OrderStatus[] = ['pending', 'paid', 'fulfilled', 'refunded', 'failed'];
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/;

/** Messages for the /manage/ Orders page (new wording, needs the client's approval; DECISIONS.md [C-16]). */
export const ORDERS_TEXT = {
  badStatus: 'Unknown order status.',
  badQuery: 'The search is too long.',
  badCursor: 'That page of results is not valid any more. Please start again.',
  notFound: 'Order not found.',
  notPaid: 'Links can only be sent for a paid order. This order is refunded, failed or not paid yet.',
  noProduct: 'This order\'s product is no longer in the catalogue.',
  badEmail: 'Please enter a valid email address.',
  notConfigured: 'Download links are not configured.',
  sendFailed: 'The email could not be sent. The links are below so you can send them yourself.',
  sent: 'New download links were emailed.',
} as const;

export interface OrdersEnv extends AdminEnv, ResendEnv {
  STRIPE_SECRET_KEY?: string;
}
export interface OrdersDeps {
  catalogue?: Catalogue;
  now?: () => Date;
  sendLinks?: (args: SendLinksArgs) => Promise<void>;
}

/** Stripe dashboard root in the key's mode: live for a live key, test otherwise (the same rule as the owner emails). Only the address, never the key. */
export function stripeDashboardHome(key: string | undefined): string {
  const live = /^(sk|rk)_live_/.test(String(key ?? ''));
  return `https://dashboard.stripe.com/${live ? '' : 'test/'}`;
}

/** Stripe dashboard page for an order: its payment, else its invoice. Test or live by the key's prefix (as the owner emails). */
export function stripeDashboardUrl(order: Pick<OrderRow, 'stripe_payment_intent_id' | 'stripe_invoice_id'>, key: string | undefined): string | null {
  const base = stripeDashboardHome(key);
  const pi = order.stripe_payment_intent_id;
  if (pi && /^pi_[A-Za-z0-9_]+$/.test(pi)) return `${base}payments/${pi}`;
  const inv = order.stripe_invoice_id;
  if (inv && /^in_[A-Za-z0-9_]+$/.test(inv)) return `${base}invoices/${inv}`;
  return null;
}

function itemsOf(order: OrderRow): OrderItem[] {
  try {
    const v = JSON.parse(order.items_json) as unknown;
    return Array.isArray(v) ? (v as OrderItem[]).filter((i) => i && typeof i.sku === 'string') : [];
  } catch { return []; }
}

/**
 * C-17: what the buyer told us at checkout, as label/value lines for the order detail (read-only). Labels are the
 * owner-email ones (EMAIL_TEXT.labels, DECISIONS.md [C-17]). Orders made before the questions existed show only
 * what they have (the combined dates and venue text, if any).
 */
export function answerLines(order: OrderRow, catalogue: Catalogue): { label: string; value: string }[] {
  const L = EMAIL_TEXT.labels;
  const out: { label: string; value: string }[] = [];
  const add = (label: string, value: string | null | undefined) => { if (value?.trim()) out.push({ label, value: value.trim() }); };
  add(L.contactPerson, order.contact_name);
  add(L.state, isState(order.state) ? stateOptionLabel(order.state, formText(catalogue.checkoutForm)) : null);
  add(L.howHeard, howHeardText(order.how_heard, order.how_heard_other, formText(catalogue.checkoutForm)));
  add(L.performanceDates, order.performance_dates);
  add(L.performanceVenue, order.performance_venue);
  if (!order.performance_dates?.trim() && !order.performance_venue?.trim()) add(L.datesAndVenue, order.performance_details);
  return out;
}

interface StepRow { order_id: string; step: string; completed_at: string }

interface LicenceNumberRow { order_id: string; licence_number: string }

/** C-20: every licence number of these orders (one per package), oldest first. */
async function licenceNumbersFor(env: OrdersEnv, ids: string[]): Promise<LicenceNumberRow[]> {
  if (!ids.length) return [];
  const r = await env.DB.prepare(`SELECT order_id, licence_number FROM licences WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY issued_at, licence_number`)
    .bind(...ids).all<LicenceNumberRow>();
  return r.results;
}

/** The order's own number first (older readers know only that one), then the others. */
function numbersOf(order: OrderRow, rows: LicenceNumberRow[]): string[] {
  const out = order.licence_number ? [order.licence_number] : [];
  for (const r of rows) if (r.order_id === order.id && !out.includes(r.licence_number)) out.push(r.licence_number);
  return out;
}

function summary(order: OrderRow, catalogue: Catalogue, steps: StepRow[], stripeKey: string | undefined, licenceRows: LicenceNumberRow[] = []) {
  const items = itemsOf(order);
  const product = mainProduct(order, catalogue);
  const perusal = product ? perusalEntry(product, order.perusal_musical) : undefined;
  return {
    id: order.id,
    created: order.created_at,
    status: order.status,
    customerEmail: order.customer_email,
    school: order.school_name,
    productNames: items.map((i) => (Object.hasOwn(catalogue.products, i.sku) ? catalogue.products[i.sku].name : i.sku)),
    amount: order.amount_total,
    currency: order.currency,
    licenceNumber: order.licence_number,
    // C-20: all of the order's licence numbers (a cart has one per package); licenceNumber stays the first.
    licenceNumbers: numbersOf(order, licenceRows),
    perusalMusical: order.perusal_musical ? { slug: order.perusal_musical, title: perusal?.musicalTitle ?? null } : null,
    steps: steps.filter((s) => s.order_id === order.id).map((s) => ({ step: s.step, completedAt: s.completed_at })),
    stripeDashboardUrl: stripeDashboardUrl(order, stripeKey),
    canResend: order.status === 'paid' || order.status === 'fulfilled',
  };
}

async function stepsFor(env: OrdersEnv, ids: string[]): Promise<StepRow[]> {
  if (!ids.length) return [];
  const r = await env.DB.prepare(`SELECT order_id, step, completed_at FROM fulfilment_steps WHERE order_id IN (${ids.map(() => '?').join(',')}) ORDER BY completed_at`)
    .bind(...ids).all<StepRow>();
  return r.results;
}

const encodeCursor = (o: OrderRow) => b64urlEncode(new TextEncoder().encode(JSON.stringify([o.created_at, o.id])));
function decodeCursor(s: string): [string, string] | null {
  const b = b64urlDecode(s);
  if (!b) return null;
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(b)) as unknown;
    return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' && ID_RE.test(v[1]) && v[0].length <= 40 ? [v[0], v[1]] : null;
  } catch { return null; }
}

/** GET /api/manage/orders?status=&q=&cursor=&limit= (newest first, at most 100 a page). */
export async function handleListOrders(request: Request, env: OrdersEnv, deps: OrdersDeps = {}): Promise<Response> {
  const url = new URL(request.url);
  const status = url.searchParams.get('status') ?? '';
  const q = (url.searchParams.get('q') ?? '').trim();
  const cursorRaw = url.searchParams.get('cursor') ?? '';
  const limitRaw = url.searchParams.get('limit');
  if (status && !STATUSES.includes(status as OrderStatus)) return fail('bad_request', ORDERS_TEXT.badStatus, 400);
  if (q.length > 100) return fail('bad_request', ORDERS_TEXT.badQuery, 400);
  const limit = limitRaw && /^\d{1,3}$/.test(limitRaw) ? Math.min(Math.max(Number(limitRaw), 1), ORDERS_PAGE) : ORDERS_PAGE;
  const cursor = cursorRaw ? decodeCursor(cursorRaw) : null;
  if (cursorRaw && !cursor) return fail('bad_request', ORDERS_TEXT.badCursor, 400);

  const where: string[] = [];
  const args: unknown[] = [];
  if (status) { where.push('status = ?'); args.push(status); }
  if (q) {
    const like = `%${q.toLowerCase().replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    // C-20: a licence number finds its order whichever of the order's licences it is.
    where.push(`(lower(customer_email) LIKE ? ESCAPE '\\' OR lower(school_name) LIKE ? ESCAPE '\\' OR upper(COALESCE(licence_number, '')) = ? OR id = ?
      OR id IN (SELECT order_id FROM licences WHERE upper(licence_number) = ?))`);
    args.push(like, like, q.toUpperCase(), q, q.toUpperCase());
  }
  if (cursor) { where.push('(created_at < ? OR (created_at = ? AND id < ?))'); args.push(cursor[0], cursor[0], cursor[1]); }
  const sql = `SELECT * FROM orders ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id DESC LIMIT ?`;
  const rows = (await env.DB.prepare(sql).bind(...args, limit + 1).all<OrderRow>()).results;
  const page = rows.slice(0, limit);
  const catalogue = deps.catalogue ?? getCatalogue();
  const steps = await stepsFor(env, page.map((o) => o.id));
  const numbers = await licenceNumbersFor(env, page.map((o) => o.id));
  return json({
    ok: true,
    orders: page.map((o) => summary(o, catalogue, steps, env.STRIPE_SECRET_KEY, numbers)),
    nextCursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
  });
}

/** GET /api/manage/orders/<id> */
export async function handleOrderDetail(id: string, env: OrdersEnv, deps: OrdersDeps = {}): Promise<Response> {
  if (!ID_RE.test(id)) return fail('not_found', ORDERS_TEXT.notFound, 404);
  const order = await getOrderById(env.DB, id);
  if (!order) return fail('not_found', ORDERS_TEXT.notFound, 404);
  const catalogue = deps.catalogue ?? getCatalogue();
  const steps = await stepsFor(env, [order.id]);
  const licences = (await env.DB.prepare('SELECT licence_number, musical_slug, school_name, performances, issued_at, expires_at, amends_licence_number FROM licences WHERE order_id = ?')
    .bind(order.id).all<Record<string, unknown>>()).results;
  const { lines } = await orderJobLines(env.DB, order, catalogue);
  const numberRows = licences.map((l) => ({ order_id: order.id, licence_number: String(l.licence_number) }));
  return json({
    ok: true,
    order: {
      ...summary(order, catalogue, steps, env.STRIPE_SECRET_KEY, numberRows),
      updated: order.updated_at,
      performances: order.performances,
      performanceDetails: order.performance_details,
      contactName: order.contact_name ?? null,
      howHeard: order.how_heard ?? null,
      howHeardOther: order.how_heard_other ?? null,
      performanceDates: order.performance_dates ?? null,
      performanceVenue: order.performance_venue ?? null,
      answers: answerLines(order, catalogue),
      existingLicenceNumber: order.existing_licence_number ?? null,
      items: itemsOf(order).map((i) => ({
        sku: i.sku,
        name: Object.hasOwn(catalogue.products, i.sku) ? catalogue.products[i.sku].name : i.sku,
        kind: Object.hasOwn(catalogue.products, i.sku) ? catalogue.products[i.sku].kind : null,
        quantity: i.quantity, unitAmount: i.unitAmount,
        // C-20 (additive): a cart's package count, perusal musical and the package an extra line belongs to.
        ...(i.performances !== undefined ? { performances: i.performances } : {}),
        ...(i.musical !== undefined ? { musical: i.musical } : {}),
        ...(i.extraFor !== undefined ? { extraFor: i.extraFor } : {}),
      })),
      // C-20: what was bought, one entry per product (extra performances folded into their package), with its licence.
      lines: lines.map((l) => ({
        sku: l.sku, name: l.product.name, kind: l.product.kind,
        performances: l.licence?.performances ?? l.performances,
        perusalMusical: l.musical ? { slug: l.musical, title: perusalEntry(l.product, l.musical)?.musicalTitle ?? null } : null,
        licenceNumber: l.licence?.licence_number ?? null,
      })),
      licences: licences.map((l) => ({
        licenceNumber: l.licence_number, musical: l.musical_slug, school: l.school_name, performances: l.performances,
        issuedAt: l.issued_at, expiresAt: l.expires_at, amends: l.amends_licence_number,
      })),
    },
  });
}

const RESEND_ERRORS: Record<number, { error: string; message: string }> = {
  409: { error: 'not_paid', message: ORDERS_TEXT.notPaid },
  500: { error: 'not_configured', message: ORDERS_TEXT.notConfigured },
  502: { error: 'send_failed', message: ORDERS_TEXT.sendFailed },
};

/** POST /api/manage/orders/<id>/resend {to?} */
export async function handleOrderResend(request: Request, id: string, env: OrdersEnv, email: string, deps: OrdersDeps = {}): Promise<Response> {
  const body = await readJson(request);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', ORDERS_TEXT.badEmail, 413);
  let to: string | undefined;
  if (body.to !== undefined && body.to !== null && body.to !== '') {
    to = typeof body.to === 'string' ? body.to.trim() : '';
    if (!to || to.length > 254 || !EMAIL_RE.test(to)) return fail('invalid_email', ORDERS_TEXT.badEmail, 400);
  }
  if (!ID_RE.test(id)) return fail('not_found', ORDERS_TEXT.notFound, 404);
  const order = await getOrderById(env.DB, id);
  if (!order) return fail('not_found', ORDERS_TEXT.notFound, 404);
  const now = deps.now?.() ?? new Date();
  const r = await resendOrderLinks(order, env, {
    catalogue: deps.catalogue, now: deps.now, sendLinks: deps.sendLinks, newEmail: to, requestedBy: email,
    log: (f) => console.log(JSON.stringify({ src: 'manage-resend', ...f })),
  });
  const changed = to && to.toLowerCase() !== order.customer_email.toLowerCase();
  await audit(env.DB, email, 'order-resend', `${order.id}: ${r.status === 200 ? (r.body.sent ? 'sent' : 'links issued') : `refused (${r.status})`}${changed ? ' to a corrected address' : ''}`, now);
  if (r.status === 200) return json({ ok: true, message: ORDERS_TEXT.sent, ...r.body });
  if (r.status === 409 && r.body.error === 'Order product is not in the catalogue.') return json({ ok: false, error: 'no_product', message: ORDERS_TEXT.noProduct }, 409);
  const e = RESEND_ERRORS[r.status] ?? { error: 'server', message: ORDERS_TEXT.notConfigured };
  // A failed send still hands back the fresh links (as /api/admin/resend does) so they can be sent by hand.
  const { error: _ignored, ...rest } = r.body;
  return json({ ok: false, ...e, ...(r.status === 502 ? rest : r.status === 409 ? { status: rest.status } : {}) }, r.status);
}
