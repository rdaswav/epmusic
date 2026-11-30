// HTTP layer for POST /api/admin/resend (C-04): re-issues an order's download
// links for the owner. The path is also protected by a Cloudflare Access
// application (deliverables/F-build-plan.md §6); this handler verifies the
// Access JWT itself, so there is no way in without one. The only bypass is
// `deps.verifyAccess`, which tests inject and the route never passes.
//
// Order of checks: method (405) -> Access JWT (config 403, missing 401,
// invalid 403) -> same-origin JSON request (CSRF, 403/415) -> body (400)
// -> order (404) -> status paid/fulfilled (409) -> sign -> optional send.
import { getCatalogue, type Catalogue, type CatalogueProduct } from './catalogue';
import { getOrderById, getOrderBySession, type D1Database, type OrderItem, type OrderRow } from './db';
import {
  AccessConfigError, AccessMissingError, verifyAccessJwt, type AccessEnv, type AccessIdentity,
} from './access';
import { findProduct, orderJobLines, type JobLine } from './fulfilment';
import { signCartLinks } from './fulfilment-steps';
import { orderLines } from './cart';
import { linkExpiry, LinkConfigError, signDownloadLinks, siteOrigin, type DownloadLink, type LinkEnv } from './links';

export interface ResendEnv extends AccessEnv, LinkEnv {
  DB: D1Database;
}

export interface SendLinksArgs {
  order: OrderRow;
  product: CatalogueProduct;
  /** newEmail when given, else the order's email. */
  to: string;
  links: DownloadLink[];
  /** ISO-8601 UTC. */
  expiresAt: string;
  /** Access identity of the admin who asked (for the audit trail). */
  requestedBy: string;
  env: ResendEnv;
  /** C-20: an order of several products: every line with its links (`links` is all of them together). */
  lines?: ResendLine[];
}

/** C-20: one product line of a cart order with its fresh links. */
export interface ResendLine { line: JobLine; links: DownloadLink[] }

/** C-20: the per-line part of a cart resend's response (additive: single-product orders have no `items`). */
function itemsBody(lines: ResendLine[]) {
  return lines.map(({ line, links }) => ({
    sku: line.sku, name: line.product.name, musical: line.musical, licenceNumber: line.licence?.licence_number ?? null, links,
  }));
}

export interface ResendDeps {
  catalogue?: Catalogue;
  /** Fetch used for the Access JWKS. Tests inject a mock. */
  fetch?: typeof fetch;
  now?: () => Date;
  /** TEST ONLY: replaces Access JWT verification. The route must never pass this. */
  verifyAccess?: (request: Request, env: ResendEnv) => Promise<AccessIdentity>;
  /** Sends the links by email. C-06 implements it; without it the links are only returned. */
  sendLinks?: (args: SendLinksArgs) => Promise<void>;
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'private, no-store', ...extra },
  });
const err = (error: string, status: number, extra: Record<string, string> = {}) => json({ error }, status, extra);

/** Ids and outcomes, plus the admin's Access identity. Never the buyer's email. */
function logLine(fields: Record<string, unknown>) {
  console.log(JSON.stringify({ src: 'admin-resend', ...fields }));
}

const MAX_BODY_BYTES = 4096;
const ID_RE = /^[A-Za-z0-9_-]{1,255}$/;
export const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[A-Za-z]{2,}$/;

function sameOrigin(request: Request, env: ResendEnv): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site && site !== 'same-origin' && site !== 'none') return false;
  const origin = request.headers.get('origin');
  if (!origin) return true;
  const allowed = new Set([new URL(request.url).origin]);
  try { allowed.add(new URL(siteOrigin(env)).origin); } catch { /* SITE_URL unset */ }
  return allowed.has(origin);
}

interface ResendInput { orderId?: string; sessionId?: string; newEmail?: string }

async function readInput(request: Request): Promise<ResendInput | string> {
  const raw = await request.text();
  if (raw.length > MAX_BODY_BYTES) return 'Request too large.';
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return 'Body must be JSON.'; }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return 'Body must be a JSON object.';
  const o = v as Record<string, unknown>;
  const s = (k: string) => (typeof o[k] === 'string' ? (o[k] as string).trim() : o[k] == null ? '' : null);
  const orderId = s('orderId');
  const sessionId = s('sessionId');
  const newEmail = s('newEmail');
  if (orderId === null || sessionId === null || newEmail === null) return 'Fields must be strings.';
  if (!!orderId === !!sessionId) return 'Give exactly one of orderId or sessionId.';
  const id = orderId || sessionId;
  if (!ID_RE.test(id)) return 'Invalid id.';
  if (newEmail && (newEmail.length > 254 || !EMAIL_RE.test(newEmail))) return 'Invalid newEmail.';
  return { orderId: orderId || undefined, sessionId: sessionId || undefined, newEmail: newEmail || undefined };
}

export function mainProduct(order: OrderRow, catalogue: Catalogue): CatalogueProduct | undefined {
  try {
    const items = JSON.parse(order.items_json) as OrderItem[];
    return Array.isArray(items) && items[0] ? findProduct(catalogue, items[0].sku) : undefined;
  } catch {
    return undefined;
  }
}

export async function handleResend(request: Request, env: ResendEnv, deps: ResendDeps = {}): Promise<Response> {
  if (request.method.toUpperCase() !== 'POST') return err('Method not allowed', 405, { allow: 'POST' });

  let who: AccessIdentity;
  try {
    who = deps.verifyAccess
      ? await deps.verifyAccess(request, env)
      : await verifyAccessJwt(request, env, { fetch: deps.fetch, now: deps.now });
  } catch (e) {
    if (e instanceof AccessConfigError) {
      logLine({ outcome: 'config_error', error: e.message });
      return err('Forbidden', 403);
    }
    if (e instanceof AccessMissingError) {
      logLine({ outcome: 'unauthenticated' });
      return err('Unauthorized', 401);
    }
    logLine({ outcome: 'forbidden', reason: (e as Error).message });
    return err('Forbidden', 403);
  }

  if (!sameOrigin(request, env)) {
    logLine({ requestedBy: who.subject, outcome: 'cross_origin_refused' });
    return err('Forbidden', 403);
  }
  if (!(request.headers.get('content-type') ?? '').toLowerCase().startsWith('application/json')) {
    return err('Content-Type must be application/json.', 415);
  }
  const input = await readInput(request);
  if (typeof input === 'string') return err(input, 400);

  const order = input.orderId
    ? await getOrderById(env.DB, input.orderId)
    : await getOrderBySession(env.DB, input.sessionId!);
  if (!order) {
    logLine({ requestedBy: who.subject, outcome: 'order_not_found' });
    return err('Order not found.', 404);
  }
  const r = await resendOrderLinks(order, env, {
    catalogue: deps.catalogue, now: deps.now, sendLinks: deps.sendLinks, newEmail: input.newEmail, requestedBy: who.subject, log: logLine,
  });
  return json(r.body, r.status);
}

export interface ResendCoreOptions {
  catalogue?: Catalogue;
  now?: () => Date;
  sendLinks?: (args: SendLinksArgs) => Promise<void>;
  /** A corrected address (already validated), else the order's own. Not saved on the order. */
  newEmail?: string;
  /** Who asked: the Access identity, or the signed-in admin's email (C-16). */
  requestedBy: string;
  log: (fields: Record<string, unknown>) => void;
}
export interface ResendResult { status: number; body: Record<string, unknown> }

/**
 * Re-issues an order's links: the shared core of POST /api/admin/resend and
 * POST /api/manage/orders/<id>/resend (C-16). Only paid or fulfilled orders
 * (else 409); fresh links from the same deliverableKeys rule as fulfilment
 * (perusal one-file rule, bucket listing); 500 when links are not configured;
 * 502 with the links when sending failed.
 */
export async function resendOrderLinks(order: OrderRow, env: ResendEnv, o: ResendCoreOptions): Promise<ResendResult> {
  const logLine = o.log;
  if (order.status !== 'paid' && order.status !== 'fulfilled') {
    logLine({ requestedBy: o.requestedBy, orderId: order.id, outcome: 'order_not_payable', status: order.status });
    return { status: 409, body: { error: 'Order is not paid.', status: order.status } };
  }
  const catalogue = o.catalogue ?? getCatalogue();
  const product = mainProduct(order, catalogue);
  if (!product) {
    logLine({ requestedBy: o.requestedBy, orderId: order.id, outcome: 'sku_not_in_catalogue' });
    return { status: 409, body: { error: 'Order product is not in the catalogue.' } };
  }

  // C-20: an order of several products re-issues the links of every line (and its licence PDF).
  const parsed = orderLines(order, catalogue);
  const cart = parsed.lines.length > 1;
  const all = cart ? (await orderJobLines(env.DB, order, catalogue)).lines : [];
  if (cart && parsed.unknown.length) {
    logLine({ requestedBy: o.requestedBy, orderId: order.id, outcome: 'sku_not_in_catalogue' });
    return { status: 409, body: { error: 'Order product is not in the catalogue.' } };
  }

  const now = o.now?.() ?? new Date();
  let links: DownloadLink[];
  let expiresAt: string;
  let lines: ResendLine[] | undefined;
  try {
    expiresAt = new Date(linkExpiry(env, now) * 1000).toISOString();
    const log = (f: Record<string, unknown>) => logLine({ requestedBy: o.requestedBy, orderId: order.id, ...f });
    if (cart) {
      const signed = await signCartLinks({ order, lines: all }, env, now, { log });
      lines = all.map((line, i) => ({ line, links: signed[i] }));
      links = signed.flat();
    } else {
      links = await signDownloadLinks(order, product, env, now, { log });
    }
  } catch (e) {
    if (!(e instanceof LinkConfigError)) throw e;
    logLine({ requestedBy: o.requestedBy, orderId: order.id, outcome: 'config_error', error: e.message });
    return { status: 500, body: { error: 'Download links are not configured.' } };
  }

  const to = o.newEmail ?? order.customer_email;
  const base = { requestedBy: o.requestedBy, orderId: order.id, emailChanged: !!o.newEmail, links: links.length };
  let sent = false;
  if (o.sendLinks && to) {
    try {
      await o.sendLinks({ order, product, to, links, expiresAt, requestedBy: o.requestedBy, env, ...(lines ? { lines } : {}) });
      sent = true;
    } catch (e) {
      logLine({ ...base, outcome: 'send_failed', error: (e as Error).message });
      return { status: 502, body: { error: 'Sending failed; the links are below.', orderId: order.id, links, expiresAt, sent, to, ...(lines ? { items: itemsBody(lines) } : {}) } };
    }
  }
  logLine({ ...base, outcome: sent ? 'resent' : 'links_issued' });
  return { status: 200, body: { orderId: order.id, links, expiresAt, sent, to: to || null, ...(lines ? { items: itemsBody(lines) } : {}) } };
}
