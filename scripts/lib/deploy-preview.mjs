// Build and deploy the preview Worker (S-04p). Logic only; scripts/deploy-preview.mjs is the CLI.
//
// How the adapter output is deployed (checked against the installed @astrojs/cloudflare 13.7 and
// wrangler 4): `astro build` writes dist/server/wrangler.json (a copy of wrangler.jsonc plus the
// adapter's ASSETS/IMAGES/SESSION bindings and `main: entry.mjs`) and .wrangler/deploy/config.json,
// a redirect to it. A plain `wrangler deploy` (no -c) follows that redirect and uploads dist/server
// plus the static assets in dist/client. Passing `-c wrangler.jsonc` would skip the redirect and
// deploy the wrong thing, so we never do. SESSION must already be pinned in wrangler.jsonc (cf-setup
// does it); otherwise wrangler auto-provisions a fresh namespace on each deploy.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CfApiError, createCfClient } from './cf-setup.mjs';
import { wranglerConfigState } from './wrangler-config.mjs';
import { ROOT, WORKER_NAME, createLogger, liveModeProblems, loadPreviewEnv, savePreviewEnv } from './setup-common.mjs';

export const USAGE = `Usage: node scripts/deploy-preview.mjs [--dry-run] [--skip-build]
Env:   CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID (required)
       SITE_URL (optional; learned from the deploy), PUBLIC_TINA_CLIENT_ID + TINA_TOKEN (TinaCloud build), PUBLIC_TURNSTILE_SITE_KEY`;

/** Picks the Worker's workers.dev URL out of wrangler's output (origin only), or null. */
export function parseWorkersDevUrl(output, worker = WORKER_NAME) {
  const found = [...String(output).matchAll(/https:\/\/[a-z0-9][a-z0-9.-]*\.workers\.dev/gi)].map((m) => m[0].toLowerCase());
  if (!found.length) return null;
  return found.find((u) => u.startsWith(`https://${worker}.`)) ?? found[0];
}

/** Environment for the build child: what the site needs at build time, no account or payment secrets. */
export function buildEnv(env) {
  const out = {};
  const drop = /^(CLOUDFLARE_|STRIPE_|RESEND_|DOWNLOAD_SIGNING_KEY$|TURNSTILE_SECRET_KEY$|ACCESS_)/;
  for (const [k, v] of Object.entries(env)) if (v !== undefined && !drop.test(k)) out[k] = v;
  out.PREVIEW_NOINDEX = '1';
  return out;
}

/** The default build: scripts/build.mjs (Tina cloud if the TinaCloud env is present, else local). `env` comes from buildEnv(). */
export function defaultBuild(env, cwd = ROOT) {
  execFileSync(process.execPath, [path.join(cwd, 'scripts', 'build.mjs')], { cwd, env, stdio: 'inherit' });
}

/**
 * Returns { exitCode, url }. deps: runner (wrangler), build (env -> void), fetch (Cloudflare API only),
 * fs, log, cwd.
 */
/**
 * @param {{ argv?: string[], env?: Record<string, string | undefined>, deps?: any }} [opts]
 * @returns {Promise<{ exitCode: number, url?: string }>}
 */
export async function runDeployPreview({ argv = [], env = process.env, deps = {} } = {}) {
  const log = deps.log ?? createLogger({ secrets: [env.CLOUDFLARE_API_TOKEN, env.TINA_TOKEN, env.STRIPE_SECRET_KEY, env.STRIPE_TEST_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET, env.RESEND_API_KEY] });
  const flags = { dryRun: false, skipBuild: false, help: false };
  const errors = [];
  for (const a of argv) {
    if (a === '--dry-run') flags.dryRun = true;
    else if (a === '--skip-build') flags.skipBuild = true;
    else if (a === '--help' || a === '-h') flags.help = true;
    else errors.push(`unknown argument: ${a}`);
  }
  if (flags.help) { log.log(USAGE); return { exitCode: 0 }; }
  if (errors.length) { for (const e of errors) log.error(`error: ${e}`); log.error(USAGE); return { exitCode: 2 }; }

  const cwd = deps.cwd ?? ROOT;
  const fs = deps.fs ?? { existsSync, readFileSync, writeFileSync };
  const merged = loadPreviewEnv(env, { cwd, fs });

  // Guards first: nothing is built, uploaded or contacted while live mode is anywhere in sight.
  const problems = liveModeProblems(merged);
  const siteUrl = (merged.SITE_URL ?? '').trim();
  if (siteUrl) {
    let host = '';
    try { host = new URL(siteUrl).hostname; } catch { problems.push('SITE_URL is not a valid URL'); }
    if (host && !host.endsWith('.workers.dev')) {
      problems.push(`SITE_URL (${host}) is not a workers.dev host. deploy:preview only deploys previews; the production deploy belongs to L-01.`);
    }
  }
  for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) if (!merged[k]) problems.push(`${k} is not set`);
  if (problems.length && !(flags.dryRun && problems.every((p) => /is not set$/.test(p)))) {
    for (const p of problems) log.error(`error: ${p}`);
    log.error('Refusing to build or deploy.');
    return { exitCode: 1 };
  }

  const cloud = Boolean(merged.TINA_TOKEN && merged.PUBLIC_TINA_CLIENT_ID);
  const build = deps.build ?? ((e) => defaultBuild(e, cwd));

  if (flags.dryRun) {
    log.log('deploy-preview --dry-run: nothing is built, uploaded or contacted.');
    for (const p of problems) log.log(`note: ${p}`);
    log.log(`would: build with scripts/build.mjs (Tina ${cloud ? 'cloud' : 'local mode: /admin will not work on the preview until H1-03'}), SITE_URL ${siteUrl || 'not known yet'}, PREVIEW_NOINDEX=1`);
    log.log('       preview build: robots.txt "Disallow: /", X-Robots-Tag: noindex on every route, no sitemap');
    log.log('would: wrangler deploy (follows .wrangler/deploy/config.json to dist/server/wrangler.json)');
    log.log('would: read the workers.dev URL from the output; set the SITE_URL Worker secret if missing or changed');
    log.log('       if SITE_URL was not the deployed URL at build time: rebuild and redeploy once');
    log.log('then:  pnpm setup:stripe, then the real-service tests (C-11).');
    return { exitCode: problems.length ? 1 : 0 };
  }

  // Pre-flight on the repo state.
  try {
    const st = wranglerConfigState(fs.readFileSync(path.join(cwd, 'wrangler.jsonc'), 'utf8'));
    if (st.placeholder) throw new Error('wrangler.jsonc still has the placeholder D1 id: run pnpm setup:cloudflare first');
    if (!st.kvId) throw new Error('wrangler.jsonc does not pin the SESSION KV namespace id: run pnpm setup:cloudflare first');
  } catch (e) {
    log.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    return { exitCode: 1 };
  }
  if (!cloud) log.log('note: no TinaCloud credentials (PUBLIC_TINA_CLIENT_ID, TINA_TOKEN): building in Tina local mode, so /admin will not work on the preview.');
  if (!merged.PUBLIC_TURNSTILE_SITE_KEY) log.log('note: PUBLIC_TURNSTILE_SITE_KEY is not set: the invoice and contact forms cannot show the Turnstile widget.');

  const deploy = () => {
    log.log('Deploying with wrangler...');
    const r = deps.runner.run(['deploy', '--keep-vars']);
    log.log(String(r.stdout ?? '').trim());
    if (r.status !== 0) {
      log.error(String(r.stderr ?? '').trim());
      throw new Error(`wrangler deploy failed (exit ${r.status})`);
    }
    return parseWorkersDevUrl(`${r.stdout}\n${r.stderr}`);
  };

  try {
    let builtFor = siteUrl;
    const buildNow = (url) => {
      const e = buildEnv({ ...merged, ...(url ? { SITE_URL: url } : {}) });
      log.log(`Building (Tina ${cloud ? 'cloud' : 'local'} mode, SITE_URL ${url || 'unknown'})...`);
      build(e);
    };

    if (!flags.skipBuild) buildNow(siteUrl);
    let url = deploy() ?? (siteUrl || null);
    if (!url) throw new Error('could not find the workers.dev URL in wrangler output and SITE_URL is not set');
    log.log(`Deployed: ${url}`);

    // SITE_URL drives canonical URLs, the (absent) sitemap and Checkout's success_url. If the build
    // did not know it, rebuild once with the real URL and redeploy.
    if (url !== builtFor && !flags.skipBuild) {
      log.log(`SITE_URL was ${builtFor || 'unknown'} at build time but the deployment is ${url}: rebuilding and redeploying once.`);
      buildNow(url);
      builtFor = url;
      const again = deploy();
      if (again && again !== url) throw new Error(`the second deploy reported a different URL (${again})`);
    }

    // The Worker reads SITE_URL at runtime (download links, checkout redirects): keep the secret right.
    const cf = createCfClient({ token: merged.CLOUDFLARE_API_TOKEN, accountId: merged.CLOUDFLARE_ACCOUNT_ID, fetch: deps.fetch });
    let names = new Set();
    try {
      names = new Set(((await cf.get(cf.acct(`/workers/scripts/${WORKER_NAME}/secrets`))).result ?? []).map((s) => s.name));
    } catch (e) {
      if (!(e instanceof CfApiError && e.isNotFound)) throw e;
    }
    if (!names.has('SITE_URL') || url !== siteUrl) {
      const r = deps.runner.run(['secret', 'put', 'SITE_URL', '--name', WORKER_NAME, '-c', 'wrangler.jsonc'], { input: url });
      if (r.status !== 0) { log.error(String(r.stderr ?? '').trim()); throw new Error('could not set the SITE_URL Worker secret'); }
      log.log(`Worker secret SITE_URL set to ${url}.`);
    }
    savePreviewEnv({ SITE_URL: url }, { cwd, fs });

    log.log('');
    log.log(`Preview URL: ${url}`);
    log.log('Next steps:');
    log.log('  1. pnpm setup:stripe          (creates the test-mode webhook for this URL and stores its secret)');
    log.log('  2. check the preview is noindex:  curl -s ' + url + '/robots.txt   (expect "Disallow: /")');
    log.log('  3. C-11: real-service tests, see tests/integration/README.md and deliverables/G-deploy-runbook.md');
    return { exitCode: 0, url };
  } catch (e) {
    log.error(`error: ${e instanceof Error ? e.message : String(e)}`);
    return { exitCode: 1 };
  }
}
