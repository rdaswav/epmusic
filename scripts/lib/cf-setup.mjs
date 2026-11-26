// Idempotent Cloudflare account setup for EPmusic (S-04p). Logic only: scripts/cf-setup.mjs is the
// CLI wrapper. Every collaborator (fetch, wrangler runner, file system, logger) is injected, so the
// unit tests run it against a fake API and a stub runner and never touch the network.
//
// Steps (each safe to re-run; `--only <step>` runs one, `verify` always runs first):
//   verify     token and account
//   d1         get-or-create D1 database "epmusic"
//   r2         get-or-create PRIVATE R2 bucket "epmusic-deliverables" (never public, never r2.dev)
//   kv         get-or-create the KV namespace behind the adapter's SESSION binding
//   subdomain  read (optionally register) the account's workers.dev subdomain; gives the preview URL
//   patch      write the real D1 id and the pinned SESSION KV id into wrangler.jsonc (comments kept)
//   migrate    wrangler d1 migrations apply DB --remote
//   turnstile  optional: widget for the preview hostname (site key + secret captured)
//   access     optional: Access application + Allow policy for /api/admin/*
//   secrets    wrangler secret put for every secret and runtime setting (values via stdin only)
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { D1_PLACEHOLDER, patchWranglerConfig, wranglerConfigState } from './wrangler-config.mjs';
import {
  ROOT, WORKER_NAME, createLogger, describeSecret, isTestSecretKey, liveModeProblems, loadPreviewEnv, savePreviewEnv,
} from './setup-common.mjs';

export const STEPS = ['verify', 'd1', 'r2', 'kv', 'subdomain', 'patch', 'migrate', 'turnstile', 'access', 'secrets'];
export const D1_NAME = 'epmusic';
export const R2_BUCKET = 'epmusic-deliverables';
export const KV_TITLE = 'epmusic-session';
export const TURNSTILE_NAME = 'EPmusic site forms';
export const ACCESS_APP_NAME = 'EPmusic admin';
export const ACCESS_POLICY_NAME = 'EPmusic admin owners';
export const API_BASE = 'https://api.cloudflare.com/client/v4';

const ACCOUNT_ID_RE = /^[0-9a-f]{32}$/i;
const TEAM_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const AUD_RE = /^[A-Za-z0-9]{16,128}$/;

// ---- Cloudflare REST client --------------------------------------------------------------------

export class CfApiError extends Error {
  constructor(message, { status, errors = [] } = {}) {
    super(message);
    this.name = 'CfApiError';
    this.status = status;
    this.errors = errors;
    this.codes = errors.map((e) => e.code);
  }
  /** Token lacks the permission (or the product is not enabled). */
  get isPermission() {
    return this.status === 401 || this.status === 403 || this.codes.includes(10000);
  }
  /** Cloudflare's "does not exist" for Workers things: code 10007. */
  get isNotFound() {
    return this.status === 404 || this.codes.includes(10007);
  }
}

export function createCfClient({ token, accountId, fetch: f = globalThis.fetch, base = API_BASE }) {
  async function call(method, apiPath, { query, body } = {}) {
    const qs = query ? `?${new URLSearchParams(query)}` : '';
    const res = await f(`${base}${apiPath}${qs}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON error page */ }
    if (!res.ok || json?.success === false) {
      const errors = Array.isArray(json?.errors) ? json.errors : [];
      const why = errors.map((e) => `${e.code ?? '?'} ${e.message ?? ''}`.trim()).join('; ') || res.statusText || 'request failed';
      throw new CfApiError(`${method} ${apiPath}: HTTP ${res.status}: ${why}`, { status: res.status, errors });
    }
    return json ?? {};
  }
  const acct = (p) => `/accounts/${accountId}${p}`;
  return {
    accountId,
    get: (p, query) => call('GET', p, { query }),
    post: (p, body) => call('POST', p, { body }),
    put: (p, body) => call('PUT', p, { body }),
    del: (p) => call('DELETE', p),
    acct,
    /** All pages of a list endpoint that answers with `result: []` and `result_info.total_pages`. */
    async list(p, query = {}) {
      const out = [];
      for (let page = 1; page <= 50; page++) {
        const r = await call('GET', p, { query: { ...query, page: String(page), per_page: '100' } });
        const items = Array.isArray(r.result) ? r.result : [];
        out.push(...items);
        const pages = r.result_info?.total_pages;
        if (!pages || page >= pages || items.length === 0) break;
      }
      return out;
    },
  };
}

// ---- arguments ---------------------------------------------------------------------------------

export function parseArgs(argv) {
  const flags = { dryRun: false, only: null, help: false };
  const errors = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else if (a === '--only' || a.startsWith('--only=')) {
      const v = a === '--only' ? argv[++i] : a.slice('--only='.length);
      if (!v) { errors.push('--only needs a step name'); continue; }
      flags.only = [...(flags.only ?? []), ...v.split(',').map((s) => s.trim()).filter(Boolean)];
    } else errors.push(`unknown argument: ${a}`);
  }
  for (const s of flags.only ?? []) if (!STEPS.includes(s)) errors.push(`unknown step "${s}" (steps: ${STEPS.join(', ')})`);
  return { flags, errors };
}

export const USAGE = `Usage: node scripts/cf-setup.mjs [--dry-run] [--only <step>[,<step>]]
Steps: ${STEPS.join(', ')}
Env:   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (required); see deliverables/G-deploy-runbook.md`;

// ---- helpers -----------------------------------------------------------------------------------

const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ''; } };
const csv = (v) => String(v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const isHttps = (u) => { try { return new URL(u).protocol === 'https:'; } catch { return false; } };

/** Preview hostname: from SITE_URL if it is a workers.dev URL, else from the account subdomain. */
function previewHost(ctx) {
  const fromSite = hostOf(ctx.env.SITE_URL ?? '');
  if (fromSite.endsWith('.workers.dev')) return fromSite;
  return ctx.state.subdomain ? `${WORKER_NAME}.${ctx.state.subdomain}.workers.dev` : '';
}

function readConfigText(ctx) {
  return ctx.fs.readFileSync(path.join(ctx.cwd, 'wrangler.jsonc'), 'utf8');
}

// ---- resource helpers (get-or-create, cached in ctx.state) -------------------------------------

async function ensureD1(ctx) {
  if (ctx.state.d1) return ctx.state.d1;
  const found = (await ctx.cf.list(ctx.cf.acct('/d1/database'), { name: D1_NAME })).find((d) => d.name === D1_NAME);
  if (found) return (ctx.state.d1 = { id: found.uuid, created: false });
  const r = await ctx.cf.post(ctx.cf.acct('/d1/database'), { name: D1_NAME });
  return (ctx.state.d1 = { id: r.result.uuid, created: true });
}

async function ensureKv(ctx) {
  if (ctx.state.kv) return ctx.state.kv;
  const found = (await ctx.cf.list(ctx.cf.acct('/storage/kv/namespaces'))).find((n) => n.title === KV_TITLE);
  if (found) return (ctx.state.kv = { id: found.id, created: false });
  const r = await ctx.cf.post(ctx.cf.acct('/storage/kv/namespaces'), { title: KV_TITLE });
  return (ctx.state.kv = { id: r.result.id, created: true });
}

async function listSecretNames(ctx) {
  if (ctx.state.secretNames) return ctx.state.secretNames;
  try {
    const r = await ctx.cf.get(ctx.cf.acct(`/workers/scripts/${WORKER_NAME}/secrets`));
    ctx.state.secretNames = new Set((r.result ?? []).map((s) => s.name));
  } catch (e) {
    // No Worker yet: nothing is set. Anything else (auth, network) must not look like "unset":
    // we would then replace the download signing key and invalidate every emailed link.
    if (e instanceof CfApiError && e.isNotFound) ctx.state.secretNames = new Set();
    else throw e;
  }
  return ctx.state.secretNames;
}

// ---- steps -------------------------------------------------------------------------------------

const steps = {
  verify: {
    title: 'Verify token and account',
    plan: () => [
      `GET /accounts/<id>/tokens/verify (falls back to /user/tokens/verify), then GET /accounts/<id>`,
    ],
    async run(ctx) {
      let status;
      try {
        status = (await ctx.cf.get(ctx.cf.acct('/tokens/verify'))).result?.status;
      } catch (e) {
        if (!(e instanceof CfApiError) || (e.status !== 404 && e.status !== 400 && e.status !== 403 && e.status !== 401)) throw e;
        status = (await ctx.cf.get('/user/tokens/verify')).result?.status;
      }
      if (status !== 'active') throw new Error(`the API token is not active (status: ${status ?? 'unknown'})`);
      let name = '';
      try {
        name = (await ctx.cf.get(ctx.cf.acct(''))).result?.name ?? '';
      } catch (e) {
        if (e instanceof CfApiError && e.isPermission) {
          throw new Error('the token cannot read the account: add "Account Settings: Read" and check CLOUDFLARE_ACCOUNT_ID');
        }
        throw e;
      }
      return { status: 'done', detail: `token active, account ${name ? `"${name}"` : ctx.accountId.slice(0, 6) + '...'} reachable` };
    },
  },

  d1: {
    title: `D1 database "${D1_NAME}"`,
    plan: () => [`get-or-create D1 database "${D1_NAME}" (GET /d1/database?name=, POST only when absent)`],
    async run(ctx) {
      const d = await ensureD1(ctx);
      return { status: d.created ? 'created' : 'reused', detail: `id ${d.id}` };
    },
  },

  r2: {
    title: `R2 bucket "${R2_BUCKET}" (private)`,
    plan: () => [
      `get-or-create R2 bucket "${R2_BUCKET}" (no public access, no r2.dev, no custom domain)`,
      'check that the r2.dev domain and custom domains are off; warn (never change them) if not',
    ],
    async run(ctx) {
      const r = await ctx.cf.get(ctx.cf.acct('/r2/buckets'), { name_contains: R2_BUCKET });
      const buckets = r.result?.buckets ?? [];
      let created = false;
      if (!buckets.some((b) => b.name === R2_BUCKET)) {
        await ctx.cf.post(ctx.cf.acct('/r2/buckets'), { name: R2_BUCKET });
        created = true;
      }
      const problems = [];
      let verified = true;
      try {
        const managed = await ctx.cf.get(ctx.cf.acct(`/r2/buckets/${R2_BUCKET}/domains/managed`));
        if (managed.result?.enabled) problems.push('r2.dev public URL is ENABLED');
        const custom = await ctx.cf.get(ctx.cf.acct(`/r2/buckets/${R2_BUCKET}/domains/custom`));
        if ((custom.result?.domains ?? []).length) problems.push('a custom domain is attached');
      } catch (e) {
        if (!(e instanceof CfApiError)) throw e;
        verified = false;
      }
      if (problems.length) {
        return {
          status: 'warn',
          detail: `PUBLIC ACCESS: ${problems.join('; ')}. Turn it off in the dashboard (R2 > ${R2_BUCKET} > Settings). This script never changes it.`,
        };
      }
      return { status: created ? 'created' : 'reused', detail: verified ? 'private (no r2.dev, no custom domain)' : 'could not verify public-access settings (token lacks R2 read?); check the dashboard' };
    },
  },

  kv: {
    title: `KV namespace "${KV_TITLE}" (SESSION binding)`,
    plan: () => [`get-or-create KV namespace "${KV_TITLE}"`],
    async run(ctx) {
      const k = await ensureKv(ctx);
      return { status: k.created ? 'created' : 'reused', detail: `id ${k.id}` };
    },
  },

  subdomain: {
    title: 'workers.dev subdomain (preview URL)',
    plan: (ctx) => [
      'GET /workers/subdomain',
      ctx.env.WORKERS_SUBDOMAIN ? `register "${ctx.env.WORKERS_SUBDOMAIN}" if the account has none` : 'if the account has none: skipped unless WORKERS_SUBDOMAIN is set',
    ],
    async run(ctx) {
      try {
        const r = await ctx.cf.get(ctx.cf.acct('/workers/subdomain'));
        if (r.result?.subdomain) {
          ctx.state.subdomain = r.result.subdomain;
          return { status: 'reused', detail: `${WORKER_NAME}.${r.result.subdomain}.workers.dev` };
        }
      } catch (e) {
        if (!(e instanceof CfApiError) || !(e.isNotFound || e.isPermission)) throw e;
      }
      const want = (ctx.env.WORKERS_SUBDOMAIN ?? '').trim().toLowerCase();
      if (!want) {
        return { status: 'skipped', detail: 'no workers.dev subdomain on the account. Register one in the dashboard (Workers & Pages), or set WORKERS_SUBDOMAIN and re-run --only subdomain' };
      }
      if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(want)) throw new Error('WORKERS_SUBDOMAIN is not a valid subdomain label');
      await ctx.cf.put(ctx.cf.acct('/workers/subdomain'), { subdomain: want });
      ctx.state.subdomain = want;
      return { status: 'created', detail: `${WORKER_NAME}.${want}.workers.dev` };
    },
  },

  patch: {
    title: 'Patch wrangler.jsonc (D1 id, pinned SESSION KV id)',
    plan: (ctx) => {
      const lines = ['set the DB binding database_id and pin kv_namespaces SESSION, keeping all comments (text-level edit)'];
      try {
        const st = wranglerConfigState(readConfigText(ctx));
        lines.push(`currently: database_id ${st.placeholder ? 'is the local placeholder' : st.d1Id}; SESSION id ${st.kvId ?? 'not pinned'}`);
      } catch { /* unreadable in a dry run: skip the hint */ }
      return lines;
    },
    async run(ctx) {
      const d1 = await ensureD1(ctx);
      const kv = await ensureKv(ctx);
      const file = path.join(ctx.cwd, 'wrangler.jsonc');
      const before = ctx.fs.readFileSync(file, 'utf8');
      const { text, changes } = patchWranglerConfig(before, { d1Id: d1.id, kvId: kv.id });
      if (text === before) return { status: 'reused', detail: 'wrangler.jsonc already holds both ids' };
      ctx.fs.writeFileSync(file, text);
      return { status: 'updated', detail: `${changes.join('; ')} (commit wrangler.jsonc: ids are not secrets)` };
    },
  },

  migrate: {
    title: 'Apply D1 migrations (remote)',
    plan: (ctx) => {
      const dir = path.join(ctx.cwd, 'migrations');
      const files = ctx.fs.existsSync(dir) ? ctx.fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort() : [];
      return [`wrangler d1 migrations apply DB --remote -c wrangler.jsonc  (${files.length} migration files: ${files.join(', ') || 'none'})`];
    },
    async run(ctx) {
      const st = wranglerConfigState(readConfigText(ctx));
      if (st.placeholder) throw new Error('wrangler.jsonc still has the placeholder database_id: run the "patch" step first');
      const r = ctx.runner.run(['d1', 'migrations', 'apply', 'DB', '--remote', '-c', 'wrangler.jsonc']);
      ctx.log.log(indent(r.stdout));
      if (r.status !== 0) {
        ctx.log.error(indent(r.stderr));
        throw new Error(`wrangler d1 migrations apply failed (exit ${r.status})`);
      }
      const none = /no migrations to apply/i.test(r.stdout);
      return { status: none ? 'reused' : 'done', detail: none ? 'database already up to date' : 'migrations applied' };
    },
  },

  turnstile: {
    title: 'Turnstile widget (optional)',
    plan: (ctx) => [
      ctx.env.PUBLIC_TURNSTILE_SITE_KEY && ctx.env.TURNSTILE_SECRET_KEY
        ? 'keys already supplied in the environment: nothing to create'
        : `get-or-create widget "${TURNSTILE_NAME}" for the preview hostname${ctx.env.TURNSTILE_EXTRA_DOMAINS ? ` + ${ctx.env.TURNSTILE_EXTRA_DOMAINS}` : ''}; site key goes to .env.preview, secret straight into the Worker secret`,
    ],
    async run(ctx) {
      if (ctx.env.PUBLIC_TURNSTILE_SITE_KEY && ctx.env.TURNSTILE_SECRET_KEY) {
        return { status: 'skipped', detail: 'PUBLIC_TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY are already supplied; no widget created' };
      }
      const domains = [...new Set([previewHost(ctx), ...csv(ctx.env.TURNSTILE_EXTRA_DOMAINS)].filter(Boolean))];
      if (!domains.length) return { status: 'skipped', detail: 'preview hostname unknown: run the subdomain step or set SITE_URL' };
      const path0 = ctx.cf.acct('/challenges/widgets');
      const existing = (await ctx.cf.list(path0)).find((w) => w.name === TURNSTILE_NAME);
      let widget;
      let status;
      if (existing) {
        widget = (await ctx.cf.get(`${path0}/${existing.sitekey}`)).result ?? existing;
        const have = new Set(widget.domains ?? []);
        if (!domains.every((d) => have.has(d))) {
          const merged = [...new Set([...(widget.domains ?? []), ...domains])];
          widget = (await ctx.cf.put(`${path0}/${existing.sitekey}`, { name: TURNSTILE_NAME, mode: widget.mode ?? 'managed', domains: merged })).result ?? widget;
          status = 'updated';
        } else status = 'reused';
      } else {
        widget = (await ctx.cf.post(path0, { name: TURNSTILE_NAME, mode: 'managed', domains })).result;
        status = 'created';
      }
      ctx.state.turnstileSiteKey = widget.sitekey;
      if (widget.secret) {
        ctx.state.turnstileSecret = widget.secret;
        ctx.log.addSecret(widget.secret);
      }
      return {
        status,
        detail: `site key ${widget.sitekey}; secret ${widget.secret ? 'captured (will be stored as a Worker secret)' : 'not returned by the API: set TURNSTILE_SECRET_KEY by hand'}; domains ${domains.join(', ')}`,
      };
    },
  },

  access: {
    title: 'Cloudflare Access for /api/admin/* (optional)',
    plan: (ctx) => [
      ctx.env.ACCESS_ALLOWED_EMAILS ? `Allow policy for ${csv(ctx.env.ACCESS_ALLOWED_EMAILS).length} email(s), application "${ACCESS_APP_NAME}"` : 'skipped unless ACCESS_ALLOWED_EMAILS is set',
      'destinations: ACCESS_APP_HOSTNAMES, else the preview hostname, each with path api/admin/',
      'captures the AUD tag and the team domain (organization auth_domain)',
    ],
    async run(ctx) {
      const emails = csv(ctx.env.ACCESS_ALLOWED_EMAILS);
      if (!emails.length) return { status: 'skipped', detail: 'ACCESS_ALLOWED_EMAILS is not set' };
      if (emails.some((e) => !/^[^\s@,]+@[^\s@,]+\.[^\s@,]+$/.test(e))) throw new Error('ACCESS_ALLOWED_EMAILS has an entry that is not an email address');
      const hosts = csv(ctx.env.ACCESS_APP_HOSTNAMES);
      if (!hosts.length && previewHost(ctx)) hosts.push(previewHost(ctx));
      if (!hosts.length) return { status: 'skipped', detail: 'no hostname: set ACCESS_APP_HOSTNAMES or run the subdomain step' };

      const org = (await ctx.cf.get(ctx.cf.acct('/access/organizations'))).result;
      const teamDomain = String(org?.auth_domain ?? '').toLowerCase();
      if (!TEAM_DOMAIN_RE.test(teamDomain)) throw new Error('Zero Trust is not set up on this account (no team domain). Do the Zero Trust onboarding in the dashboard first');

      const include = emails.map((email) => ({ email: { email } }));
      const policiesPath = ctx.cf.acct('/access/policies');
      let policy = (await ctx.cf.list(policiesPath)).find((p) => p.name === ACCESS_POLICY_NAME);
      let policyStatus = 'reused';
      if (!policy) {
        policy = (await ctx.cf.post(policiesPath, { name: ACCESS_POLICY_NAME, decision: 'allow', include })).result;
        policyStatus = 'created';
      } else {
        const have = new Set((policy.include ?? []).map((i) => i?.email?.email).filter(Boolean));
        if (have.size !== emails.length || !emails.every((e) => have.has(e))) {
          policy = (await ctx.cf.put(`${policiesPath}/${policy.id}`, { name: ACCESS_POLICY_NAME, decision: 'allow', include })).result ?? policy;
          policyStatus = 'updated';
        }
      }

      const appsPath = ctx.cf.acct('/access/apps');
      const destinations = hosts.map((h) => ({ type: 'public', uri: `${h}/api/admin/` }));
      let app = (await ctx.cf.list(appsPath)).find((a) => a.name === ACCESS_APP_NAME);
      let appStatus = 'reused';
      let note = '';
      if (!app) {
        app = (await ctx.cf.post(appsPath, {
          name: ACCESS_APP_NAME, type: 'self_hosted', session_duration: '24h', app_launcher_visible: false,
          destinations, policies: [policy.id],
        })).result;
        appStatus = 'created';
      } else {
        const have = new Set((app.destinations ?? []).map((d) => d.uri));
        const missing = destinations.filter((d) => !have.has(d.uri)).map((d) => d.uri);
        if (missing.length) note = ` WARNING: existing application lacks destination(s) ${missing.join(', ')}; add them in the dashboard.`;
      }
      if (!AUD_RE.test(String(app?.aud ?? ''))) throw new Error('Access application has no usable AUD tag');
      ctx.state.accessAud = app.aud;
      ctx.state.accessTeamDomain = teamDomain;
      return {
        status: appStatus === 'created' || policyStatus === 'created' ? 'created' : policyStatus === 'updated' ? 'updated' : 'reused',
        detail: `application ${appStatus}, policy ${policyStatus}; team domain ${teamDomain}; AUD captured; hosts ${hosts.join(', ')}${note}`,
      };
    },
  },

  secrets: {
    title: 'Worker secrets and runtime settings (wrangler secret put, values on stdin)',
    plan: (ctx) => collectSecrets(ctx, { forPlan: true }).map((s) => `${s.name}: ${s.note}`),
    async run(ctx) {
      const names = await listSecretNames(ctx);
      const items = collectSecrets(ctx, { existing: names });
      const results = [];
      let failed = 0;
      for (const item of items) {
        if (item.skip) { results.push(`${item.name}: skipped (${item.skip})`); if (item.bad) failed++; continue; }
        if (item.secret) ctx.log.addSecret(item.value);
        const r = ctx.runner.run(['secret', 'put', item.name, '--name', WORKER_NAME, '-c', 'wrangler.jsonc'], { input: item.value });
        if (r.status !== 0) {
          ctx.log.error(indent(r.stderr));
          results.push(`${item.name}: FAILED (wrangler exit ${r.status})`);
          failed++;
        } else results.push(`${item.name}: ${names.has(item.name) ? 'updated' : 'set'}${item.generated ? ' (generated)' : ''}`);
      }
      return { status: failed ? 'failed' : 'done', detail: results.join('\n      '), failed: failed > 0 };
    },
  },
};

const indent = (s) => String(s ?? '').trim().split('\n').filter(Boolean).map((l) => `      ${l}`).join('\n');

/** The list of Worker secrets to write, with validation. Values are never put in `note`. */
export function collectSecrets(ctx, { existing = new Set(), forPlan = false } = {}) {
  const env = ctx.env;
  const out = [];
  const SECRET_NAMES = new Set(['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TURNSTILE_SECRET_KEY', 'DOWNLOAD_SIGNING_KEY']);
  const add = (name, value, { validate, source, generated = false } = {}) => {
    if (!value) {
      out.push({ name, skip: 'not provided', note: forPlan ? `not in the environment (${source}); skipped unless an earlier step supplies it` : `not provided (${source}): skipped` });
      return;
    }
    const bad = validate ? validate(value) : null;
    if (bad) {
      out.push({ name, skip: bad, bad: true, note: `INVALID: ${bad}` });
      return;
    }
    out.push({ name, value, generated, secret: SECRET_NAMES.has(name), note: SECRET_NAMES.has(name) ? `${describeSecret(value)} from ${source}` : `from ${source}` });
  };

  const stripeKey = env.STRIPE_SECRET_KEY || env.STRIPE_TEST_SECRET_KEY;
  add('STRIPE_SECRET_KEY', stripeKey, {
    source: 'STRIPE_SECRET_KEY or STRIPE_TEST_SECRET_KEY',
    validate: (v) => (isTestSecretKey(v) ? null : 'must start with sk_test_ (test mode only)'),
  });
  add('STRIPE_WEBHOOK_SECRET', env.STRIPE_WEBHOOK_SECRET || env.STRIPE_TEST_WEBHOOK_SECRET, {
    source: 'STRIPE_WEBHOOK_SECRET or STRIPE_TEST_WEBHOOK_SECRET (scripts/stripe-setup.mjs sets it itself)',
    validate: (v) => (v.startsWith('whsec_') ? null : 'must start with whsec_'),
  });
  add('RESEND_API_KEY', env.RESEND_API_KEY, { source: 'RESEND_API_KEY', validate: (v) => (v.startsWith('re_') ? null : 'must start with re_') });
  add('TURNSTILE_SECRET_KEY', env.TURNSTILE_SECRET_KEY || ctx.state.turnstileSecret, { source: env.TURNSTILE_SECRET_KEY ? 'TURNSTILE_SECRET_KEY' : 'the Turnstile step' });

  // Download signing key: a supplied one is written; otherwise generate one only if none is set.
  if (env.DOWNLOAD_SIGNING_KEY) {
    add('DOWNLOAD_SIGNING_KEY', env.DOWNLOAD_SIGNING_KEY, {
      source: 'DOWNLOAD_SIGNING_KEY',
      validate: (v) => (new TextEncoder().encode(v).length >= 32 ? null : 'must be at least 32 bytes'),
    });
  } else if (existing.has('DOWNLOAD_SIGNING_KEY')) {
    out.push({ name: 'DOWNLOAD_SIGNING_KEY', skip: 'already set on the Worker; kept so emailed links stay valid', note: 'already set: kept' });
  } else if (forPlan) {
    out.push({ name: 'DOWNLOAD_SIGNING_KEY', note: 'generated (48 random bytes) only if not already set on the Worker' });
  } else {
    out.push({ name: 'DOWNLOAD_SIGNING_KEY', value: randomBytes(48).toString('base64'), generated: true, secret: true, note: 'generated' });
  }

  const siteUrl = env.SITE_URL || (previewHost(ctx) ? `https://${previewHost(ctx)}` : '');
  add('SITE_URL', siteUrl, { source: 'SITE_URL or the workers.dev subdomain', validate: (v) => (isHttps(v) ? null : 'must be an https URL') });
  add('ACCESS_TEAM_DOMAIN', env.ACCESS_TEAM_DOMAIN || ctx.state.accessTeamDomain, {
    source: 'ACCESS_TEAM_DOMAIN or the Access step',
    validate: (v) => (TEAM_DOMAIN_RE.test(v) && !v.startsWith('your-team.') ? null : 'must be <team>.cloudflareaccess.com (not the .env.example placeholder)'),
  });
  add('ACCESS_AUD', env.ACCESS_AUD || ctx.state.accessAud, {
    source: 'ACCESS_AUD or the Access step',
    validate: (v) => (AUD_RE.test(v) ? null : 'must be 16-128 letters and digits (not the .env.example placeholder)'),
  });
  add('OWNER_EMAIL', env.OWNER_EMAIL, { source: 'OWNER_EMAIL', validate: (v) => (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? null : 'not an email address') });
  add('EMAIL_FROM', env.EMAIL_FROM, { source: 'EMAIL_FROM', validate: (v) => (/@/.test(v) ? null : 'needs an email address, e.g. EPmusic <orders@epmusic.com.au>') });
  add('DOWNLOAD_LINK_DAYS', env.DOWNLOAD_LINK_DAYS, {
    source: 'DOWNLOAD_LINK_DAYS',
    validate: (v) => (/^\d{1,3}$/.test(v) && Number(v) >= 1 && Number(v) <= 366 ? null : 'whole days, 1 to 366'),
  });
  // STRIPE_LIVE_ALLOWED is never set by these scripts.
  return out;
}

// ---- driver ------------------------------------------------------------------------------------

export function selectSteps(flags) {
  if (!flags.only) return STEPS;
  const want = new Set(flags.only);
  want.add('verify');
  return STEPS.filter((s) => want.has(s));
}

/**
 * Runs the setup. Returns { exitCode, report }. `deps` supplies fetch, runner, fs, out/err, cwd.
 * In dry-run mode no network, no wrangler and no file write happens: the plan is printed.
 */
/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, deps?: any }} [opts]
 * @returns {Promise<{ exitCode: number, report: { step: string, status: string, detail?: string, failed?: boolean }[] }>}
 */
export async function runSetup({ argv = [], env = process.env, deps = {} } = {}) {
  const log = deps.log ?? createLogger({ secrets: [env.CLOUDFLARE_API_TOKEN, env.STRIPE_SECRET_KEY, env.STRIPE_TEST_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.STRIPE_TEST_WEBHOOK_SECRET, env.RESEND_API_KEY, env.TURNSTILE_SECRET_KEY, env.DOWNLOAD_SIGNING_KEY] });
  const { flags, errors } = parseArgs(argv);
  if (flags.help) { log.log(USAGE); return { exitCode: 0, report: [] }; }
  if (errors.length) { for (const e of errors) log.error(`error: ${e}`); log.error(USAGE); return { exitCode: 2, report: [] }; }

  const cwd = deps.cwd ?? ROOT;
  const fs = deps.fs ?? { existsSync, readFileSync, writeFileSync, readdirSync };
  const merged = loadPreviewEnv(env, { cwd, fs });

  const problems = liveModeProblems(merged);
  for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) if (!merged[k]) problems.push(`${k} is not set`);
  if (merged.CLOUDFLARE_ACCOUNT_ID && !ACCOUNT_ID_RE.test(merged.CLOUDFLARE_ACCOUNT_ID)) problems.push('CLOUDFLARE_ACCOUNT_ID must be 32 hex characters');
  if (problems.length) {
    for (const p of problems) log.error(`error: ${p}`);
    if (!flags.dryRun || problems.some((p) => /LIVE|live/.test(p))) return { exitCode: 1, report: [] };
  }

  const selected = selectSteps(flags);
  const ctx = {
    env: merged, cwd, fs, log, state: {}, accountId: merged.CLOUDFLARE_ACCOUNT_ID,
    runner: deps.runner,
    cf: merged.CLOUDFLARE_API_TOKEN && merged.CLOUDFLARE_ACCOUNT_ID
      ? createCfClient({ token: merged.CLOUDFLARE_API_TOKEN, accountId: merged.CLOUDFLARE_ACCOUNT_ID, fetch: deps.fetch })
      : null,
  };

  if (flags.dryRun) {
    log.log(`cf-setup --dry-run: no network calls, no wrangler, no file writes. Worker "${WORKER_NAME}".`);
    log.log(`inputs: CLOUDFLARE_API_TOKEN ${describeSecret(merged.CLOUDFLARE_API_TOKEN)}, CLOUDFLARE_ACCOUNT_ID ${merged.CLOUDFLARE_ACCOUNT_ID ? 'set' : 'not set'}`);
    for (const name of selected) {
      const s = steps[name];
      log.log(`\n[${name}] ${s.title}`);
      for (const line of s.plan(ctx)) log.log(`  would: ${line}`);
    }
    log.log('\nNothing was changed. Run without --dry-run to apply.');
    return { exitCode: problems.length ? 1 : 0, report: [] };
  }

  const report = [];
  let exitCode = 0;
  const optional = new Set(['turnstile', 'access', 'subdomain']);
  for (const name of selected) {
    const s = steps[name];
    log.log(`[${name}] ${s.title}`);
    try {
      const r = await s.run(ctx);
      report.push({ step: name, ...r });
      if (r.status === 'warn' || r.failed) exitCode = 1;
      log.log(`  ${r.status}: ${r.detail}`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (optional.has(name) && e instanceof CfApiError && e.isPermission) {
        report.push({ step: name, status: 'skipped', detail: `the token lacks the permission (${msg}). Optional step; add the permission and re-run --only ${name}` });
        log.log(`  skipped: the token lacks the permission for this optional step. Add it and re-run with --only ${name}.\n    (${msg})`);
        continue;
      }
      report.push({ step: name, status: 'failed', detail: msg });
      log.error(`  failed: ${msg}`);
      exitCode = 1;
      if (!optional.has(name)) { log.error(`  stopping: later steps depend on "${name}".`); break; }
    }
  }

  // Non-secret outputs for the deploy script (written once, never in dry-run).
  const preview = {
    SITE_URL: merged.SITE_URL || (previewHost(ctx) ? `https://${previewHost(ctx)}` : ''),
    PUBLIC_TURNSTILE_SITE_KEY: ctx.state.turnstileSiteKey,
    ACCESS_TEAM_DOMAIN: ctx.state.accessTeamDomain,
    ACCESS_AUD: ctx.state.accessAud,
  };
  const saved = savePreviewEnv(preview, { cwd, fs });
  if (saved.length) log.log(`\nRecorded in .env.preview (git-ignored, no secrets): ${saved.join(', ')}`);

  log.log('\nSummary');
  for (const r of report) log.log(`  ${r.step.padEnd(10)} ${r.status}`);
  if (exitCode === 0) log.log('\nDone. Next: pnpm setup:stripe, then pnpm deploy:preview (see deliverables/G-deploy-runbook.md).');
  else log.log('\nFinished with problems (see above).');
  return { exitCode, report };
}
