// Stripe TEST-MODE webhook endpoint setup (S-04p). Logic only; scripts/stripe-setup.mjs is the CLI.
//
// - Refuses any key that does not start with sk_test_, before making any call (also in --dry-run).
// - Get-or-create the endpoint `${SITE_URL}/api/webhook` with exactly the events the Worker handles.
// - Stripe shows a signing secret only when it creates the endpoint. The secret goes straight from
//   the API response into `wrangler secret put STRIPE_WEBHOOK_SECRET` (stdin), never to a log.
// - If the endpoint exists and the secret is unknown, `--rotate` creates a replacement, stores its
//   secret, and only then deletes the old one, so the Worker never has no valid secret.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import Stripe from 'stripe';
import { CfApiError, createCfClient } from './cf-setup.mjs';
import {
  ROOT, WORKER_NAME, createLogger, describeSecret, isTestSecretKey, liveModeProblems, loadPreviewEnv,
} from './setup-common.mjs';

export const WEBHOOK_EVENTS = [
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
  'charge.refunded',
  'invoice.paid',
  'invoice.voided',
  'invoice.marked_uncollectible',
];
export const STRIPE_API = 'https://api.stripe.com';
export const ENDPOINT_DESCRIPTION = 'EPmusic site (test mode)';

export const USAGE = `Usage: node scripts/stripe-setup.mjs [--dry-run] [--rotate]
Env:   STRIPE_TEST_SECRET_KEY (sk_test_ only), SITE_URL (https), CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID (to store the secret)
       STRIPE_WEBHOOK_SECRET / STRIPE_TEST_WEBHOOK_SECRET if the secret is already known`;

export function parseArgs(argv) {
  const flags = { dryRun: false, rotate: false, help: false };
  const errors = [];
  for (const a of argv) {
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--rotate') flags.rotate = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else errors.push(`unknown argument: ${a}`);
  }
  return { flags, errors };
}

/** Webhook URL for a SITE_URL, or null if it is not a usable https origin. */
export function webhookUrl(siteUrl) {
  try {
    const u = new URL(siteUrl);
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (u.hostname === 'localhost' || u.hostname.startsWith('127.')) return null;
    return `${u.origin}/api/webhook`;
  } catch {
    return null;
  }
}

function createStripeApi({ key, fetch: f = globalThis.fetch, base = STRIPE_API }) {
  async function call(method, path, params) {
    const body = params ? new URLSearchParams(params).toString() : undefined;
    const res = await f(`${base}${path}`, {
      method,
      headers: { authorization: `Bearer ${key}`, 'content-type': 'application/x-www-form-urlencoded' },
      body,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Stripe ${method} ${path}: HTTP ${res.status}: ${json?.error?.message ?? res.statusText}`);
    if (json?.livemode === true) throw new Error('Stripe returned a LIVE-mode object. Aborting: this script is test mode only.');
    return json;
  }
  return { call };
}

/** Form-encodes enabled_events[] repeatedly. */
function formBody(entries) {
  const p = new URLSearchParams();
  for (const [k, v] of entries) p.append(k, v);
  return p;
}

async function listEndpoints(api) {
  const out = [];
  let after;
  for (let i = 0; i < 20; i++) {
    const q = new URLSearchParams({ limit: '100', ...(after ? { starting_after: after } : {}) });
    const r = await api.call('GET', `/v1/webhook_endpoints?${q}`);
    out.push(...(r.data ?? []));
    if (!r.has_more || !r.data?.length) break;
    after = r.data[r.data.length - 1].id;
  }
  return out;
}

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/**
 * Runs the Stripe setup. Returns { exitCode, outcome }.
 * exit 0 ok, 1 error, 2 usage, 3 endpoint exists but its signing secret is unknown (re-run with --rotate).
 */
/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, deps?: any }} [opts]
 * @returns {Promise<{ exitCode: number, outcome?: string }>}
 */
export async function runStripeSetup({ argv = [], env = process.env, deps = {} } = {}) {
  const log = deps.log ?? createLogger({ secrets: [env.STRIPE_TEST_SECRET_KEY, env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.STRIPE_TEST_WEBHOOK_SECRET, env.CLOUDFLARE_API_TOKEN] });
  const { flags, errors } = parseArgs(argv);
  if (flags.help) { log.log(USAGE); return { exitCode: 0 }; }
  if (errors.length) { for (const e of errors) log.error(`error: ${e}`); log.error(USAGE); return { exitCode: 2 }; }

  const cwd = deps.cwd ?? ROOT;
  const fs = deps.fs ?? { existsSync, readFileSync, writeFileSync };
  const merged = loadPreviewEnv(env, { cwd, fs });

  // 1. Refuse anything that is not a test key, before any call (and before anything else).
  const key = merged.STRIPE_TEST_SECRET_KEY || merged.STRIPE_SECRET_KEY;
  if (!key) { log.error('error: STRIPE_TEST_SECRET_KEY is not set (test-mode secret key, sk_test_...).'); return { exitCode: 1 }; }
  if (!isTestSecretKey(key)) {
    log.error('error: refusing to run: the Stripe key does not start with sk_test_. This script is test mode only (live keys wait for H3-01).');
    return { exitCode: 1 };
  }
  log.addSecret(key);
  const live = liveModeProblems(merged);
  if (live.length) { for (const p of live) log.error(`error: ${p}`); return { exitCode: 1 }; }

  const url = webhookUrl(merged.SITE_URL ?? '');
  if (!url) {
    log.error('error: SITE_URL must be the https origin the Worker is deployed at (e.g. the workers.dev preview URL). Run pnpm deploy:preview first, or set it.');
    return { exitCode: 1 };
  }
  const haveCf = Boolean(merged.CLOUDFLARE_API_TOKEN && merged.CLOUDFLARE_ACCOUNT_ID);
  const knownSecret = merged.STRIPE_WEBHOOK_SECRET || merged.STRIPE_TEST_WEBHOOK_SECRET;
  if (knownSecret) log.addSecret(knownSecret);
  const apiVersion = merged.STRIPE_WEBHOOK_API_VERSION === 'default' ? undefined : merged.STRIPE_WEBHOOK_API_VERSION || Stripe.API_VERSION;

  if (flags.dryRun) {
    log.log('stripe-setup --dry-run: no network calls, no wrangler, no writes.');
    log.log(`key: ${describeSecret(key)} (test mode)`);
    log.log(`would: get-or-create webhook endpoint ${url}${apiVersion ? ` (API version ${apiVersion})` : ''}`);
    log.log(`       events: ${WEBHOOK_EVENTS.join(', ')}`);
    log.log('       if it exists with other events: update the events (no secret needed)');
    log.log(`       if it is created: pipe its signing secret into "wrangler secret put STRIPE_WEBHOOK_SECRET" (stdin, never printed)${haveCf ? '' : '  [needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID, not set]'}`);
    log.log(`       if it exists and the secret is unknown: ${flags.rotate ? 'rotate it (create new, store secret, delete old)' : 'stop and ask for --rotate'}`);
    log.log('Nothing was changed.');
    return { exitCode: 0, outcome: 'dry-run' };
  }

  const api = createStripeApi({ key, fetch: deps.fetch });

  const storeSecret = (secret) => {
    log.addSecret(secret);
    const r = deps.runner.run(['secret', 'put', 'STRIPE_WEBHOOK_SECRET', '--name', WORKER_NAME, '-c', 'wrangler.jsonc'], { input: secret });
    if (r.status !== 0) {
      log.error(String(r.stderr ?? '').trim());
      return false;
    }
    return true;
  };

  const createEndpoint = async () => {
    const created = await api.call('POST', '/v1/webhook_endpoints', formBody([
      ['url', url],
      ['description', ENDPOINT_DESCRIPTION],
      ...(apiVersion ? [['api_version', apiVersion]] : []),
      ...WEBHOOK_EVENTS.map((e) => ['enabled_events[]', e]),
    ]).toString());
    if (!created.secret) throw new Error('Stripe did not return a signing secret for the new endpoint');
    return created;
  };

  try {
    // Storing the secret needs the Cloudflare credentials: check before creating anything, or the
    // one-time secret would be lost.
    const endpoints = await listEndpoints(api);
    const existing = endpoints.find((e) => e.url === url);

    let workerHasSecret = false;
    if (existing && !knownSecret && haveCf) {
      const cf = createCfClient({ token: merged.CLOUDFLARE_API_TOKEN, accountId: merged.CLOUDFLARE_ACCOUNT_ID, fetch: deps.fetch });
      try {
        const r = await cf.get(cf.acct(`/workers/scripts/${WORKER_NAME}/secrets`));
        workerHasSecret = (r.result ?? []).some((s) => s.name === 'STRIPE_WEBHOOK_SECRET');
      } catch (e) {
        if (!(e instanceof CfApiError && e.isNotFound)) throw e;
      }
    }

    const willCreate = !existing || flags.rotate;
    if (willCreate && !haveCf) {
      log.error('error: creating an endpoint needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to store its signing secret. Nothing was created.');
      return { exitCode: 1 };
    }

    if (existing && !flags.rotate) {
      const events = existing.enabled_events ?? [];
      const needsUpdate = !sameSet(events, WEBHOOK_EVENTS) || existing.status === 'disabled';
      if (needsUpdate) {
        await api.call('POST', `/v1/webhook_endpoints/${existing.id}`, formBody([
          ...WEBHOOK_EVENTS.map((e) => ['enabled_events[]', e]),
          ['disabled', 'false'],
        ]).toString());
        log.log(`updated: endpoint ${existing.id} now has exactly the ${WEBHOOK_EVENTS.length} expected events and is enabled.`);
      } else {
        log.log(`reused: endpoint ${existing.id} already has exactly the expected events.`);
      }
      if (knownSecret || workerHasSecret) {
        log.log(`signing secret: already known (${knownSecret ? 'supplied in the environment' : 'set on the Worker'}); not changed.`);
        return { exitCode: 0, outcome: needsUpdate ? 'updated' : 'reused' };
      }
      log.error('The endpoint exists but its signing secret is unknown (Stripe shows it only at creation) and the Worker has none.');
      log.error('Re-run with --rotate to create a replacement endpoint and store its secret.');
      return { exitCode: 3, outcome: 'secret-unknown' };
    }

    // Create (first time, or rotation): create, store the secret, only then delete the old one.
    const created = await createEndpoint();
    log.log(`created: endpoint ${created.id} (${url}) with ${WEBHOOK_EVENTS.length} events.`);
    if (!storeSecret(created.secret)) {
      log.error(`error: could not store the signing secret. The endpoint ${created.id} exists but its secret is lost: fix the Cloudflare credentials and re-run with --rotate.`);
      return { exitCode: 1, outcome: 'secret-store-failed' };
    }
    log.log('signing secret: stored as Worker secret STRIPE_WEBHOOK_SECRET (not printed).');
    if (existing) {
      await api.call('DELETE', `/v1/webhook_endpoints/${existing.id}`);
      log.log(`rotated: old endpoint ${existing.id} deleted.`);
    }
    return { exitCode: 0, outcome: existing ? 'rotated' : 'created' };
  } catch (e) {
    log.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    return { exitCode: 1, outcome: 'error' };
  }
}
