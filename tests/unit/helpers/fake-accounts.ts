// In-memory fakes of the Cloudflare and Stripe REST APIs and of the wrangler runner, for the
// setup-script tests (S-04p). They keep state between calls so a second run of a script can be
// checked for idempotence, and they record every call so tests can assert "no network" and "no
// secret in argv". Nothing here opens a socket.

export interface Call { method: string; url: string; body: unknown }

const CF = 'https://api.cloudflare.com/client/v4';
const STRIPE = 'https://api.stripe.com';

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const ok = (result: unknown, extra: Record<string, unknown> = {}) => json(200, { success: true, errors: [], messages: [], result, ...extra });
const err = (status: number, code: number, message: string) => json(status, { success: false, errors: [{ code, message }], result: null });

let counter = 0;
const hex = (n: number) => {
  counter++;
  return (counter.toString(16).padStart(8, '0') + 'abcdef0123456789abcdef0123456789').slice(0, n);
};
const uuid = () => `${hex(8)}-1111-2222-3333-${hex(12)}`;

export interface World {
  /** Resources that exist in the fake account. */
  d1: { uuid: string; name: string }[];
  buckets: { name: string }[];
  kv: { id: string; title: string }[];
  subdomain: string | null;
  widgets: { sitekey: string; secret: string; name: string; domains: string[]; mode: string }[];
  policies: { id: string; name: string; include: unknown[] }[];
  apps: { id: string; name: string; aud: string; destinations: { type: string; uri: string }[] }[];
  org: string | null;
  /** Worker secrets: name -> last value written. Undefined worker = null. */
  worker: Record<string, string> | null;
  r2Public: boolean;
  migrationsApplied: boolean;
  stripeEndpoints: { id: string; url: string; enabled_events: string[]; status: string; secret?: string }[];
  /** Path prefixes (after /accounts/<id>) that answer 403 "no permission". */
  deny: string[];
  /** Wrangler invocations, in order. */
  wrangler: { args: string[]; input?: string }[];
}

export function newWorld(over: Partial<World> = {}): World {
  return {
    d1: [], buckets: [], kv: [], subdomain: 'fake-sub', widgets: [], policies: [], apps: [], org: 'fake-team.cloudflareaccess.com',
    worker: null, r2Public: false, migrationsApplied: false, stripeEndpoints: [], deny: [], wrangler: [], ...over,
  };
}

/** A fetch that answers both API hosts from `world`. `calls` has every request. */
export function createFakeFetch(world: World) {
  const calls: Call[] = [];
  const fn = async (input: unknown, init: RequestInit = {}): Promise<Response> => {
    const url = String(input);
    const method = (init.method ?? 'GET').toUpperCase();
    const rawBody = init.body === undefined ? undefined : String(init.body);
    let body: unknown = rawBody;
    try { body = rawBody ? JSON.parse(rawBody) : undefined; } catch { /* form body */ }
    calls.push({ method, url, body: rawBody && typeof body === 'string' ? rawBody : body });
    if (url.startsWith(STRIPE)) return stripe(world, method, url.slice(STRIPE.length), rawBody ?? '', String((init.headers as Record<string, string>)?.authorization ?? ''));
    if (!url.startsWith(CF)) throw new Error(`unexpected host: ${url}`);
    return cloudflare(world, method, url.slice(CF.length), body as Record<string, unknown> | undefined);
  };
  return { fetch: fn as unknown as typeof fetch, calls };
}

function cloudflare(w: World, method: string, full: string, body: Record<string, unknown> | undefined): Response {
  const [p] = full.split('?');
  const m = /^\/accounts\/[0-9a-f]{32}(\/.*)?$/.exec(p);
  if (p === '/user/tokens/verify') return ok({ status: 'active' });
  if (!m) return err(404, 7003, `no route ${p}`);
  const sub = m[1] ?? '';
  if (w.deny.some((d) => sub.startsWith(d))) return err(403, 10000, 'Authentication error');
  const is = (meth: string, re: RegExp) => method === meth && re.test(sub);

  if (sub === '/tokens/verify') return ok({ status: 'active' });
  if (is('GET', /^$/)) return ok({ id: 'acct', name: 'Test Account' });

  if (is('GET', /^\/d1\/database$/)) return ok(w.d1, { result_info: { total_pages: 1 } });
  if (is('POST', /^\/d1\/database$/)) { const d = { uuid: uuid(), name: String(body?.name) }; w.d1.push(d); return ok(d); }

  if (is('GET', /^\/r2\/buckets$/)) return ok({ buckets: w.buckets });
  if (is('POST', /^\/r2\/buckets$/)) { w.buckets.push({ name: String(body?.name) }); return ok({ name: body?.name }); }
  if (is('GET', /^\/r2\/buckets\/[^/]+\/domains\/managed$/)) return ok({ enabled: w.r2Public, domain: 'pub-x.r2.dev' });
  if (is('GET', /^\/r2\/buckets\/[^/]+\/domains\/custom$/)) return ok({ domains: [] });

  if (is('GET', /^\/storage\/kv\/namespaces$/)) return ok(w.kv, { result_info: { total_pages: 1 } });
  if (is('POST', /^\/storage\/kv\/namespaces$/)) { const k = { id: hex(32), title: String(body?.title) }; w.kv.push(k); return ok(k); }

  if (is('GET', /^\/workers\/subdomain$/)) return w.subdomain ? ok({ subdomain: w.subdomain }) : err(404, 10007, 'no subdomain');
  if (is('PUT', /^\/workers\/subdomain$/)) { w.subdomain = String(body?.subdomain); return ok({ subdomain: w.subdomain }); }
  if (is('GET', /^\/workers\/scripts\/[^/]+\/secrets$/)) {
    return w.worker ? ok(Object.keys(w.worker).map((name) => ({ name, type: 'secret_text' }))) : err(404, 10007, 'worker not found');
  }

  if (is('GET', /^\/challenges\/widgets$/)) return ok(w.widgets.map(({ secret: _s, ...rest }) => rest), { result_info: { total_pages: 1 } });
  if (is('POST', /^\/challenges\/widgets$/)) {
    const wd = { sitekey: `0x4AAAA${hex(8)}`, secret: `0x4AAAA-SECRET-${hex(12)}`, name: String(body?.name), domains: body?.domains as string[], mode: String(body?.mode) };
    w.widgets.push(wd);
    return ok(wd);
  }
  let mm = /^\/challenges\/widgets\/([^/]+)$/.exec(sub);
  if (mm && method === 'GET') { const wd = w.widgets.find((x) => x.sitekey === mm![1]); return wd ? ok(wd) : err(404, 7003, 'no widget'); }
  if (mm && method === 'PUT') { const wd = w.widgets.find((x) => x.sitekey === mm![1])!; wd.domains = body?.domains as string[]; return ok(wd); }

  if (is('GET', /^\/access\/organizations$/)) return w.org ? ok({ auth_domain: w.org, name: 'team' }) : err(404, 12000, 'no org');
  if (is('GET', /^\/access\/policies$/)) return ok(w.policies, { result_info: { total_pages: 1 } });
  if (is('POST', /^\/access\/policies$/)) { const pol = { id: uuid(), name: String(body?.name), include: body?.include as unknown[] }; w.policies.push(pol); return ok(pol); }
  mm = /^\/access\/policies\/([^/]+)$/.exec(sub);
  if (mm && method === 'PUT') { const pol = w.policies.find((x) => x.id === mm![1])!; pol.include = body?.include as unknown[]; return ok(pol); }
  if (is('GET', /^\/access\/apps$/)) return ok(w.apps, { result_info: { total_pages: 1 } });
  if (is('POST', /^\/access\/apps$/)) {
    const app = { id: uuid(), name: String(body?.name), aud: `aud${hex(32)}`, destinations: body?.destinations as { type: string; uri: string }[] };
    w.apps.push(app);
    return ok(app);
  }
  return err(404, 7003, `no route ${method} ${sub}`);
}

function stripe(w: World, method: string, full: string, rawBody: string, auth: string): Response {
  if (!auth.startsWith('Bearer sk_test_')) return json(401, { error: { message: 'Invalid API Key provided' } });
  const [p] = full.split('?');
  const form = new URLSearchParams(rawBody);
  if (method === 'GET' && p === '/v1/webhook_endpoints') {
    return json(200, { object: 'list', data: w.stripeEndpoints.map(({ secret: _s, ...e }) => ({ ...e, livemode: false })), has_more: false });
  }
  if (method === 'POST' && p === '/v1/webhook_endpoints') {
    const e = {
      id: `we_${hex(10)}`, url: form.get('url')!, enabled_events: form.getAll('enabled_events[]'), status: 'enabled',
      secret: `whsec_${hex(8)}FAKESECRET${hex(8)}`,
    };
    w.stripeEndpoints.push(e);
    return json(200, { ...e, livemode: false });
  }
  const mm = /^\/v1\/webhook_endpoints\/(we_[^/]+)$/.exec(p);
  if (mm && method === 'POST') {
    const e = w.stripeEndpoints.find((x) => x.id === mm[1])!;
    e.enabled_events = form.getAll('enabled_events[]');
    if (form.get('disabled') === 'false') e.status = 'enabled';
    return json(200, { id: e.id, livemode: false });
  }
  if (mm && method === 'DELETE') {
    w.stripeEndpoints = w.stripeEndpoints.filter((x) => x.id !== mm[1]);
    return json(200, { id: mm[1], deleted: true });
  }
  return json(404, { error: { message: `no route ${method} ${p}` } });
}

export interface StubRunnerOptions {
  /** Stdout for `wrangler deploy`. */
  deployOutput?: string;
  /** Command names (e.g. "secret put") that should fail. */
  failOn?: string[];
}

/** Stub wrangler runner: records argv + stdin and mutates `world` like the real commands would. */
export function createStubRunner(world: World, opts: StubRunnerOptions = {}) {
  return {
    run(args: string[], o: { input?: string } = {}) {
      world.wrangler.push({ args, input: o.input });
      const name = args.slice(0, 2).join(' ');
      if (opts.failOn?.includes(name)) return { status: 1, stdout: '', stderr: `boom ${o.input ?? ''}`.trim() };
      if (name === 'secret put') {
        world.worker ??= {};
        world.worker[args[2]] = o.input ?? '';
        return { status: 0, stdout: `Success! Uploaded secret ${args[2]}\n`, stderr: '' };
      }
      if (args[0] === 'd1') {
        const first = !world.migrationsApplied;
        world.migrationsApplied = true;
        return { status: 0, stdout: first ? 'Migrations to be applied:\n0001_init.sql\n✅ done\n' : 'No migrations to apply!\n', stderr: '' };
      }
      if (args[0] === 'deploy') {
        world.worker ??= {};
        return { status: 0, stdout: opts.deployOutput ?? 'Deployed epmusic triggers\n  https://epmusic.fake-sub.workers.dev\n', stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    },
  };
}
