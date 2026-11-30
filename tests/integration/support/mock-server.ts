// One local HTTP server standing in for Stripe (/v1/*), Resend (/resend/emails) and Cloudflare Turnstile
// (/turnstile/siteverify) and GitHub issues (/github/repos/<owner>/<repo>/issues), plus a control API (/__mock/*) the tests use to read what was recorded and to
// inject failures. It keeps just enough state to behave like the real services for the paths the Worker uses:
// sessions with computed totals, invoices and items, customers, coupons, promotion codes, idempotency keys.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { randomBytes } from 'node:crypto';

type Json = Record<string, any>;

export interface RecordedRequest { n: number; service: 'stripe' | 'resend' | 'turnstile' | 'github'; method: string; path: string; body: any; idempotencyKey?: string }
export interface RecordedIssue { n: number; owner: string; repo: string; title: string; body: string; labels: string[]; number: number; authorization?: string; userAgent?: string }
export interface RecordedEmail {
  n: number; to: string; subject: string; text: string; html: string; replyTo?: string; from?: string;
  attachments: { filename: string; content: string; content_type?: string }[]; idempotencyKey?: string;
}

/** Form-encoded body with bracket notation ("a[b][0][c]=1") into nested objects and arrays. */
export function parseForm(body: string): Json {
  const out: Json = {};
  for (const [rawKey, value] of new URLSearchParams(body)) {
    const path = rawKey.replace(/\]/g, '').split('[');
    let cur: any = out;
    path.forEach((seg, i) => {
      const last = i === path.length - 1;
      const nextIsIndex = !last && /^\d+$/.test(path[i + 1]);
      if (last) { cur[seg] = value; return; }
      if (cur[seg] === undefined) cur[seg] = nextIsIndex ? [] : {};
      cur = cur[seg];
    });
  }
  return out;
}

const id = (prefix: string) => `${prefix}_test_${randomBytes(9).toString('hex')}`;

export interface MockServer {
  origin: string;
  close(): Promise<void>;
}

export async function startMockServer(): Promise<MockServer> {
  let n = 0;
  const requests: RecordedRequest[] = [];
  const emails: RecordedEmail[] = [];
  const failedEmailAttempts: { to: string; status: number }[] = [];
  const failRules: { to: string; status: number; times: number }[] = [];
  const sessions = new Map<string, Json>();
  const invoices = new Map<string, Json>();
  const invoiceItems: Json[] = [];
  const customers = new Map<string, Json>();
  const coupons = new Map<string, Json>();
  const promoCodes = new Map<string, Json>();
  const idem = new Map<string, { status: number; body: unknown }>();
  const emailIdem = new Map<string, string>();
  const issues: RecordedIssue[] = [];
  const githubFailRules: { status: number; times: number }[] = [];

  const reply = (status: number, body: unknown) => ({ status, body });
  const notFound = (what: string) => reply(404, { error: { type: 'invalid_request_error', code: 'resource_missing', message: `No such ${what}` } });

  function stripe(method: string, path: string, query: URLSearchParams, body: Json) {
    // Checkout Sessions
    if (method === 'POST' && path === '/v1/checkout/sessions') {
      const lines: Json[] = Array.isArray(body.line_items) ? body.line_items : [];
      const amount = lines.reduce((t, l) => t + Number(l.price_data?.unit_amount) * Number(l.quantity), 0);
      const sid = id('cs');
      const invoiceId = body.invoice_creation?.enabled === 'true' ? id('in') : null;
      if (invoiceId) invoices.set(invoiceId, { id: invoiceId, object: 'invoice', status: 'paid', metadata: body.invoice_creation?.invoice_data?.metadata ?? {}, hosted_invoice_url: `https://invoice.stripe.test/i/${invoiceId}` });
      const s = {
        id: sid, object: 'checkout.session', mode: body.mode, url: `https://checkout.stripe.test/c/pay/${sid}`,
        amount_total: amount, currency: 'aud', metadata: body.metadata ?? {}, custom_fields: [], payment_status: 'unpaid',
        customer_email: body.customer_email ?? null,
        status: 'open', livemode: false, invoice: invoiceId, payment_intent: null, _params: body,
      };
      sessions.set(sid, s);
      return reply(200, s);
    }
    let m: RegExpExecArray | null;
    if (method === 'GET' && (m = /^\/v1\/checkout\/sessions\/([^/]+)$/.exec(path))) {
      const s = sessions.get(m[1]); return s ? reply(200, s) : notFound('checkout.session');
    }
    // Invoices
    if (method === 'GET' && (m = /^\/v1\/invoices\/([^/]+)$/.exec(path))) {
      const i = invoices.get(m[1]); return i ? reply(200, i) : notFound('invoice');
    }
    if (method === 'POST' && path === '/v1/invoices') {
      const iid = id('in');
      const c = customers.get(body.customer);
      const inv = { ...body, id: iid, object: 'invoice', status: 'draft', customer_email: c?.email ?? null, hosted_invoice_url: null, lines: { data: [] } };
      invoices.set(iid, inv);
      return reply(200, inv);
    }
    if (method === 'POST' && (m = /^\/v1\/invoices\/([^/]+)\/(finalize|send)$/.exec(path))) {
      const i = invoices.get(m[1]); if (!i) return notFound('invoice');
      if (m[2] === 'finalize') { i.status = 'open'; i.hosted_invoice_url = `https://invoice.stripe.test/i/${i.id}`; } else i.sent = true;
      return reply(200, i);
    }
    if (method === 'DELETE' && (m = /^\/v1\/invoices\/([^/]+)$/.exec(path))) {
      const ok = invoices.delete(m[1]); return ok ? reply(200, { id: m[1], deleted: true }) : notFound('invoice');
    }
    if (method === 'POST' && path === '/v1/invoiceitems') {
      // Like Stripe: an invoice item's price_data takes a `product` id, never `product_data` (that is Checkout's shape).
      if (body.price_data && body.price_data.product_data) {
        return reply(400, { error: { type: 'invalid_request_error', code: 'parameter_unknown', param: 'price_data[product_data]', message: 'Received unknown parameter: price_data[product_data]. Did you mean product?' } });
      }
      // Also like Stripe: the unit amount of an invoice item is `unit_amount_decimal`.
      if (body.unit_amount !== undefined) {
        return reply(400, { error: { type: 'invalid_request_error', code: 'parameter_unknown', param: 'unit_amount', message: 'Received unknown parameter: unit_amount. Did you mean unit_amount_decimal?' } });
      }
      const it = { ...body, id: id('ii'), object: 'invoiceitem' };
      invoiceItems.push(it);
      const inv = invoices.get(body.invoice);
      if (inv) { inv.lines.data.push(it); }
      return reply(200, it);
    }
    // Customers
    if (method === 'GET' && path === '/v1/customers') {
      const email = query.get('email');
      return reply(200, { object: 'list', data: [...customers.values()].filter((c) => !email || c.email === email), has_more: false });
    }
    if (method === 'POST' && path === '/v1/customers') {
      const c = { ...body, id: id('cus'), object: 'customer' }; customers.set(c.id, c); return reply(200, c);
    }
    // Coupons and promotion codes
    if (method === 'GET' && (m = /^\/v1\/coupons\/([^/]+)$/.exec(path))) {
      const c = coupons.get(m[1]); return c ? reply(200, c) : notFound('coupon');
    }
    if (method === 'POST' && path === '/v1/coupons') {
      const c = { ...body, id: body.id ?? id('co'), object: 'coupon', valid: true }; coupons.set(c.id, c); return reply(200, c);
    }
    if (method === 'POST' && path === '/v1/promotion_codes') {
      const coupon = coupons.get(body.promotion?.coupon);
      if (!coupon) return notFound('coupon');
      const p = { ...body, id: id('promo'), object: 'promotion_code', active: true, times_redeemed: 0, coupon, created: Math.floor(Date.now() / 1000) };
      promoCodes.set(p.id, p);
      return reply(200, p);
    }
    if (method === 'GET' && (m = /^\/v1\/promotion_codes\/([^/]+)$/.exec(path))) {
      const p = promoCodes.get(m[1]); return p ? reply(200, p) : notFound('promotion_code');
    }
    if (method === 'GET' && path === '/v1/promotion_codes') {
      const code = query.get('code');
      return reply(200, { object: 'list', data: [...promoCodes.values()].filter((p) => !code || p.code === code), has_more: false });
    }
    return notFound(`route ${method} ${path}`);
  }

  function resend(headers: IncomingMessage['headers'], body: Json) {
    if (!/^Bearer re_test_/.test(String(headers.authorization ?? ''))) return reply(401, { name: 'invalid_api_key', message: 'API key is invalid' });
    const to = Array.isArray(body.to) ? String(body.to[0]) : String(body.to);
    const key = String(headers['idempotency-key'] ?? '');
    if (key && emailIdem.has(key)) return reply(200, { id: emailIdem.get(key) });
    const rule = failRules.find((r) => r.times > 0 && r.to === to);
    if (rule) {
      rule.times -= 1;
      failedEmailAttempts.push({ to, status: rule.status });
      return reply(rule.status, { name: 'internal_server_error', message: 'injected failure' });
    }
    const eid = id('em');
    if (key) emailIdem.set(key, eid);
    emails.push({
      n: ++n, to, subject: body.subject, text: body.text, html: body.html, replyTo: body.reply_to, from: body.from,
      attachments: body.attachments ?? [], idempotencyKey: key || undefined,
    });
    return reply(200, { id: eid });
  }

  function github(headers: IncomingMessage['headers'], owner: string, repo: string, body: Json) {
    if (!/^Bearer gh_test_/.test(String(headers.authorization ?? ''))) return reply(401, { message: 'Bad credentials' });
    if (!headers['user-agent']) return reply(403, { message: 'Request forbidden by administrative rules. Please make sure your request has a User-Agent header' });
    const rule = githubFailRules.find((r) => r.times > 0);
    if (rule) { rule.times -= 1; return reply(rule.status, { message: 'injected failure' }); }
    if (typeof body.title !== 'string' || !body.title || typeof body.body !== 'string') return reply(422, { message: 'Validation Failed' });
    const number = issues.length + 1;
    issues.push({ n: ++n, owner, repo, title: body.title, body: body.body, labels: Array.isArray(body.labels) ? body.labels : [], number, authorization: String(headers.authorization), userAgent: String(headers['user-agent']) });
    return reply(201, { number, html_url: `https://github.com/${owner}/${repo}/issues/${number}` });
  }

  function turnstile(body: Json) {
    const s = String(body.secret ?? '');
    if (s.startsWith('1x')) return reply(200, { success: true });
    if (s.startsWith('2x')) return reply(200, { success: false, 'error-codes': ['invalid-input-response'] });
    if (s.startsWith('3x')) return reply(200, { success: false, 'error-codes': ['timeout-or-duplicate'] });
    return reply(200, { success: false, 'error-codes': ['invalid-input-secret'] });
  }

  function control(method: string, path: string, query: URLSearchParams, body: any) {
    if (method === 'GET' && path === '/__mock/requests') {
      const svc = query.get('service');
      return reply(200, requests.filter((r) => !svc || r.service === svc));
    }
    if (method === 'GET' && path === '/__mock/emails') return reply(200, { emails, failedAttempts: failedEmailAttempts });
    if (method === 'GET' && path === '/__mock/stripe') {
      return reply(200, {
        sessions: [...sessions.values()], invoices: [...invoices.values()], invoiceItems,
        customers: [...customers.values()], coupons: [...coupons.values()], promotionCodes: [...promoCodes.values()],
      });
    }
    if (method === 'GET' && path === '/__mock/github') return reply(200, { issues });
    if (method === 'POST' && path === '/__mock/github-fail') {
      githubFailRules.push({ status: body.status ?? 500, times: body.times ?? 1 }); return reply(200, { ok: true });
    }
    if (method === 'POST' && path === '/__mock/resend-fail') {
      failRules.push({ to: body.to, status: body.status ?? 500, times: body.times ?? 1 }); return reply(200, { ok: true });
    }
    if (method === 'POST' && path === '/__mock/reset') {
      requests.length = 0; emails.length = 0; failedEmailAttempts.length = 0; failRules.length = 0; issues.length = 0; githubFailRules.length = 0; return reply(200, { ok: true });
    }
    return reply(404, { error: 'unknown control route' });
  }

  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const raw = Buffer.concat(chunks).toString('utf8');
    const url = new URL(req.url ?? '/', 'http://mock');
    const path = url.pathname;
    const method = req.method ?? 'GET';
    const ctype = String(req.headers['content-type'] ?? '');
    const body: Json = !raw ? {} : ctype.includes('json') ? JSON.parse(raw) : parseForm(raw);

    let out: { status: number; body: unknown };
    try {
      if (path.startsWith('/__mock/')) out = control(method, path, url.searchParams, body);
      else if (path.startsWith('/v1/')) {
        const key = req.headers['idempotency-key'] ? String(req.headers['idempotency-key']) : undefined;
        requests.push({ n: ++n, service: 'stripe', method, path, body: method === 'GET' ? Object.fromEntries(url.searchParams) : body, idempotencyKey: key });
        const cached = key && method === 'POST' ? idem.get(`${path}|${key}`) : undefined;
        out = cached ?? stripe(method, path, url.searchParams, body);
        if (key && method === 'POST' && !cached && out.status < 300) idem.set(`${path}|${key}`, out);
      } else if (path === '/resend/emails' && method === 'POST') {
        requests.push({ n: ++n, service: 'resend', method, path, body: { to: body.to, subject: body.subject }, idempotencyKey: String(req.headers['idempotency-key'] ?? '') || undefined });
        out = resend(req.headers, body);
      } else if (method === 'GET' && /^\/github\/repos\/[^/]+\/[^/]+\/(issues|pulls|issues\/\d+\/comments)$/.test(path)) {
        // C-21: the reads the manage API makes. Recorded issues with their labels; no comments, no pull requests.
        requests.push({ n: ++n, service: 'github', method, path, body: {} });
        if (!/^Bearer gh_test_/.test(String(req.headers.authorization ?? ''))) out = reply(401, { message: 'Bad credentials' });
        else if (path.endsWith('/issues')) {
          out = reply(200, [...issues].reverse().map((i) => ({
            number: i.number, state: 'open', body: i.body, labels: i.labels.map((name: string) => ({ name })), comments: 0,
            html_url: `https://github.com/${i.owner}/${i.repo}/issues/${i.number}`,
          })));
        } else out = reply(200, []);
      } else if (method === 'POST' && /^\/github\/repos\/[^/]+\/[^/]+\/issues$/.test(path)) {
        const [, , , owner, repo] = path.split('/'); // /github/repos/<owner>/<repo>/issues
        requests.push({ n: ++n, service: 'github', method, path, body: { title: body.title, labels: body.labels } });
        out = github(req.headers, owner, repo, body);
      } else if (path === '/turnstile/siteverify' && method === 'POST') {
        requests.push({ n: ++n, service: 'turnstile', method, path, body: { secret: body.secret, response: body.response } });
        out = turnstile(body);
      } else out = reply(404, { error: 'not found' });
    } catch (e) {
      out = reply(500, { error: String((e as Error).message) });
    }
    res.writeHead(out.status, { 'content-type': 'application/json', 'request-id': id('req') });
    res.end(JSON.stringify(out.body));
  });

  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const port = (server.address() as { port: number }).port;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((r) => { server.closeAllConnections?.(); server.close(() => r()); }),
  };
}
