// Builds the Worker, then runs the BUILT output (dist/server) under `wrangler dev` with local D1 and R2.
//
// Fixture files: the suite patches a COPY of the built catalogue chunk (the `const products = {...}` literal)
// to give products two explicit files, and uploads matching objects to R2 under products/<sku>/... Nothing in
// src/ or content/ changes and dist/ is untouched.
// C-16: package and choreography products deliver from the bucket listing when their `files` list is empty
// (as in content). The FIRST package and the FIRST choreography keep the explicit fixture list (back-compat);
// every other package and choreography sku is a "listing sku": `files` stays empty and its folder holds the
// flat files Script.pdf and 01 Overture.mp3 (plus the nested Tracks/ fixture, which the listing ignores).
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { getPlatformProxy } from 'wrangler';
import { FIXTURE_FILES, TURNSTILE_FAIL, TURNSTILE_PASS } from './constants';

export const ROOT = resolve(import.meta.dirname, '../../..');


export interface InstanceInfo { name: string; url: string; port: number; dir: string; persist: string }
export interface StackInfo {
  target: 'mock' | 'real';
  mockOrigin: string;
  main: InstanceInfo;
  restricted: InstanceInfo;
  secrets: { stripeWebhook: string; downloadKey: string; downloadDays: number; ownerEmail: string; githubWebhook: string };
  skus: { sku: string; kind: string; unitAmount: number; name: string; musicalTitle: string | null; perusalScripts?: { musical: string; musicalTitle: string; file: string }[] }[];
  /** Fixture bytes by R2 key. */
  fixtures: Record<string, string>;
  /** C-16: skus whose files come from the bucket listing (empty `files`). */
  listingSkus: string[];
  /** C-16: the addresses in ADMIN_EMAILS for /api/manage/. */
  adminEmails: string[];
}

const freePort = () => new Promise<number>((res, rej) => {
  const s = createServer();
  s.once('error', rej);
  s.listen(0, '127.0.0.1', () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
});

/** Deterministic, key-specific bytes so a wrong or truncated file is caught. PDF-like for .pdf. */
export function fixtureBytes(key: string): Buffer {
  const head = key.endsWith('.pdf') ? '%PDF-1.4\n' : 'ID3\u0003';
  const body = Buffer.alloc(3000);
  for (let i = 0; i < body.length; i++) body[i] = (key.charCodeAt(i % key.length) * 31 + i * 7) & 0xff;
  return Buffer.concat([Buffer.from(head, 'latin1'), Buffer.from(key + '\n'), body]);
}

export function buildWorker(): void {
  if (process.env.INTEGRATION_REUSE_BUILD === '1' && existsSync(join(ROOT, 'dist/server/entry.mjs'))) return;
  execFileSync('pnpm', ['build'], { cwd: ROOT, stdio: 'inherit' });
}

/** The flat fixture names a listing sku's folder holds (in delivery order). */
export const LISTING_FILES = ['Script.pdf', '01 Overture.mp3'] as const;

function patchedCatalogueChunk(serverDir: string): { skus: StackInfo['skus']; listingSkus: string[] } {
  const chunks = join(serverDir, 'chunks');
  for (const f of readdirSync(chunks).filter((n) => n.endsWith('.mjs'))) {
    const p = join(chunks, f);
    const src = readFileSync(p, 'utf8');
    const m = /^const products = (\{.*\});$/m.exec(src);
    if (!m) continue;
    const products = JSON.parse(m[1]) as Record<string, StackInfo['skus'][number] & { files: string[] }>;
    const explicit = new Set(['package', 'choreography'].map((k) => Object.values(products).find((x) => x.kind === k)?.sku));
    const listingSkus: string[] = [];
    for (const prod of Object.values(products)) {
      const listing = (prod.kind === 'package' || prod.kind === 'choreography') && !explicit.has(prod.sku);
      if (listing) { prod.files = []; listingSkus.push(prod.sku); } else prod.files = [...FIXTURE_FILES];
    }
    writeFileSync(p, src.replace(m[0], () => `const products = ${JSON.stringify(products)};`));
    return { listingSkus, skus: Object.values(products).map(({ sku, kind, unitAmount, name, musicalTitle, perusalScripts }) => ({ sku, kind, unitAmount, name, musicalTitle, ...(perusalScripts ? { perusalScripts } : {}) })) };
  }
  throw new Error('catalogue chunk not found in dist/server/chunks (did the build change?)');
}

function wranglerConfig(dir: string, serverDir: string, clientDir: string, persistName: string) {
  const cfg = {
    name: `epmusic-it-${persistName}`,
    main: join(serverDir, 'entry.mjs'),
    compatibility_date: '2026-06-01',
    compatibility_flags: ['nodejs_compat'],
    no_bundle: true,
    rules: [{ type: 'ESModule', globs: ['**/*.js', '**/*.mjs'] }],
    assets: { binding: 'ASSETS', directory: clientDir },
    kv_namespaces: [{ binding: 'SESSION' }],
    d1_databases: [{ binding: 'DB', database_name: 'epmusic', database_id: 'local-placeholder', migrations_dir: join(ROOT, 'migrations') }],
    r2_buckets: [{ binding: 'DELIVERABLES', bucket_name: 'epmusic-deliverables' }, { binding: 'SAMPLES', bucket_name: 'epmusic-samples' }],
  };
  const path = join(dir, 'wrangler.json');
  writeFileSync(path, JSON.stringify(cfg, null, 2));
  return path;
}

const wrangler = (args: string[]) => execFileSync(join(ROOT, 'node_modules/.bin/wrangler'), args, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false' } });

async function waitReady(url: string, child: ChildProcess, log: () => string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited early (${child.exitCode}):\n${log()}`);
    try { const r = await fetch(`${url}/api/webhook`); if (r.status === 405) return; } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`wrangler dev did not become ready:\n${log()}`);
}

export interface Running { info: StackInfo; stop(): Promise<void> }

export async function startStack(mockOrigin: string): Promise<Running> {
  const target = process.env.INTEGRATION_TARGET === 'real' ? 'real' : 'mock';
  if (target === 'real' && !(process.env.STRIPE_SECRET_KEY ?? '').startsWith('sk_test_')) {
    throw new Error('INTEGRATION_TARGET=real needs STRIPE_SECRET_KEY to be a Stripe TEST key (sk_test_...). Live keys are never used here.');
  }
  buildWorker();
  const tmp = mkdtempSync(join(tmpdir(), 'epmusic-it-'));
  const serverDir = join(tmp, 'dist/server');
  const clientDir = join(tmp, 'dist/client');
  cpSync(join(ROOT, 'dist/server'), serverDir, { recursive: true });
  // The assets directory is only needed for the ASSETS binding (signature image); a tiny copy is enough.
  mkdirSync(clientDir, { recursive: true });
  if (existsSync(join(ROOT, 'dist/client/uploads'))) cpSync(join(ROOT, 'dist/client/uploads'), join(clientDir, 'uploads'), { recursive: true });
  const { skus, listingSkus } = patchedCatalogueChunk(serverDir);

  const downloadKey = 'integration-signing-key-0123456789-abcdefghijklmnop';
  const secrets = { stripeWebhook: process.env.STRIPE_WEBHOOK_SECRET || 'whsec_integration_test_secret', downloadKey, downloadDays: 7, ownerEmail: 'owner@epmusic.test', githubWebhook: 'integration-github-webhook-secret-0123456789' };
  const fixtures: Record<string, string> = {};
  for (const { sku, perusalScripts } of skus) {
    for (const f of FIXTURE_FILES) fixtures[`products/${sku}/${f}`] = fixtureBytes(`products/${sku}/${f}`).toString('base64');
    // C-14: the perusal PDFs from the real catalogue mapping, one distinct fixture per musical.
    for (const e of perusalScripts ?? []) fixtures[`products/${sku}/${e.file}`] = fixtureBytes(`products/${sku}/${e.file}`).toString('base64');
    // C-16: a listing sku's folder also holds the flat files the listing delivers.
    if (listingSkus.includes(sku)) for (const f of LISTING_FILES) fixtures[`products/${sku}/${f}`] = fixtureBytes(`products/${sku}/${f}`).toString('base64');
  }
  const adminEmails = ['elisa@epmusic.test', secrets.ownerEmail];

  const procs: ChildProcess[] = [];
  const mkInstance = async (name: string, vars: Record<string, string>, seed: boolean): Promise<InstanceInfo> => {
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    const persist = join(dir, 'state');
    const port = name === 'main' && process.env.INTEGRATION_MAIN_PORT ? Number(process.env.INTEGRATION_MAIN_PORT) : await freePort();
    const config = wranglerConfig(dir, serverDir, clientDir, name);
    const url = `http://127.0.0.1:${port}`;
    writeFileSync(join(dir, '.dev.vars'), Object.entries({ SITE_URL: url, ...vars }).map(([k, v]) => `${k}=${v}`).join('\n') + '\n');
    wrangler(['d1', 'migrations', 'apply', 'DB', '--local', '--persist-to', persist, '--config', config]);
    if (seed) {
      const proxy = await getPlatformProxy<{ DELIVERABLES: { put(k: string, v: Uint8Array, o?: unknown): Promise<unknown> } }>({
        configPath: config, persist: { path: join(persist, 'v3') },
      });
      for (const [key, b64] of Object.entries(fixtures)) await proxy.env.DELIVERABLES.put(key, Buffer.from(b64, 'base64'), { httpMetadata: { contentType: key.endsWith('.pdf') ? 'application/pdf' : 'audio/mpeg' } });
      await proxy.dispose();
    }
    let out = '';
    const child = spawn(join(ROOT, 'node_modules/.bin/wrangler'), ['dev', '--config', config, '--port', String(port), '--inspector-port', String(await freePort()), '--local', '--persist-to', persist, '--ip', '127.0.0.1'], {
      cwd: dir, env: { ...process.env, CI: '1', WRANGLER_SEND_METRICS: 'false', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout!.on('data', (d) => { out += d; });
    child.stderr!.on('data', (d) => { out += d; });
    procs.push(child);
    await waitReady(url, child, () => out.slice(-4000));
    return { name, url, port, dir, persist };
  };

  const resendVars: Record<string, string> = target === 'mock'
    ? { RESEND_API_KEY: 're_test_integration', RESEND_API_BASE: `${mockOrigin}/resend` }
    : { RESEND_API_KEY: process.env.RESEND_API_KEY ?? '' };
  const common: Record<string, string> = {
    DOWNLOAD_SIGNING_KEY: downloadKey, DOWNLOAD_LINK_DAYS: String(secrets.downloadDays), OWNER_EMAIL: secrets.ownerEmail,
    EMAIL_FROM: 'EPmusic <orders@epmusic.test>', STRIPE_WEBHOOK_SECRET: secrets.stripeWebhook,
    ACCESS_TEAM_DOMAIN: 'epmusic-test.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64), ...resendVars,
    // C-16: client administration. A test-only secret; the listing cache is off so every request sees the bucket.
    ADMIN_EMAILS: adminEmails.join(','), ADMIN_SESSION_SECRET: 'integration-admin-session-secret-0123456789',
    PRODUCT_LISTING_CACHE_SECONDS: '0',
    // C-21: the feedback loop's GitHub webhook (a test-only secret).
    GITHUB_WEBHOOK_SECRET: secrets.githubWebhook,
  };
  const stripeMock: Record<string, string> = target === 'mock' ? { STRIPE_API_BASE: mockOrigin } : {};
  const main = await mkInstance('main', {
    ...common, ...stripeMock,
    STRIPE_SECRET_KEY: target === 'mock' ? 'sk_test_integration' : (process.env.STRIPE_SECRET_KEY ?? ''),
    TURNSTILE_SECRET_KEY: target === 'mock' ? TURNSTILE_PASS : (process.env.TURNSTILE_SECRET_KEY ?? ''),
    ...(target === 'mock' ? { TURNSTILE_VERIFY_URL: `${mockOrigin}/turnstile/siteverify` } : {}),
    // C-13: reports are filed on the mock GitHub. Real mode files nothing unless a token is supplied (it would create real issues).
    ...(target === 'mock' ? { GITHUB_ISSUES_TOKEN: 'gh_test_integration', GITHUB_API_BASE: `${mockOrigin}/github` } : process.env.GITHUB_ISSUES_TOKEN ? { GITHUB_ISSUES_TOKEN: process.env.GITHUB_ISSUES_TOKEN } : {}),
  }, true);
  // Second Worker: a live-looking Stripe key (must be refused) and Cloudflare's always-fail Turnstile secret.
  const restricted = await mkInstance('restricted', {
    ...common, STRIPE_API_BASE: mockOrigin, STRIPE_SECRET_KEY: 'sk_live_not_a_real_key_0000000000',
    TURNSTILE_SECRET_KEY: TURNSTILE_FAIL, TURNSTILE_VERIFY_URL: `${mockOrigin}/turnstile/siteverify`,
  }, false);

  return {
    info: { target, mockOrigin, main, restricted, secrets, skus, fixtures, listingSkus, adminEmails },
    async stop() {
      for (const p of procs) p.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 500));
      for (const p of procs) if (p.exitCode === null) p.kill('SIGKILL');
      rmSync(tmp, { recursive: true, force: true });
    },
  };
}
