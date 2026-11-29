// S-04p: account setup, Stripe webhook and preview deploy scripts. Everything runs against fakes of
// the Cloudflare and Stripe APIs and a stub wrangler runner: no network, no real key, no account.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLogger, liveModeProblems, parseDotenv, updateDotenv } from '../../scripts/lib/setup-common.mjs';
import { D1_PLACEHOLDER, parseJsonc, patchWranglerConfig, wranglerConfigState } from '../../scripts/lib/wrangler-config.mjs';
import { runSetup, selectSteps, parseArgs } from '../../scripts/lib/cf-setup.mjs';
import { WEBHOOK_EVENTS, runStripeSetup, webhookUrl } from '../../scripts/lib/stripe-setup.mjs';
import { buildEnv, parseWorkersDevUrl, runDeployPreview } from '../../scripts/lib/deploy-preview.mjs';
import { NOINDEX_VALUE, PREVIEW_ROBOTS, applyPreviewOutput, isPreviewBuild, previewNoindexIntegration } from '../../scripts/lib/preview.mjs';
import { onRequest } from '../../src/lib/preview-noindex-middleware';
import { createFakeFetch, createStubRunner, newWorld, type World } from './helpers/fake-accounts';

const REPO = path.resolve(__dirname, '..', '..');
const ACCOUNT = '0123456789abcdef0123456789abcdef';

// Fake values with the shapes of the real ones. None is a real key.
const SECRETS = {
  CLOUDFLARE_API_TOKEN: 'cf-FAKE-token-0123456789abcdefghij',
  STRIPE_TEST_SECRET_KEY: 'sk_test_FAKE0123456789abcdefghij',
  STRIPE_TEST_WEBHOOK_SECRET: 'whsec_FAKE0123456789abcdefghij',
  RESEND_API_KEY: 're_FAKE_0123456789abcdefghij',
  DOWNLOAD_SIGNING_KEY: 'FAKE-signing-key-0123456789-abcdefghijklmnop',
};
const baseEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
  CLOUDFLARE_API_TOKEN: SECRETS.CLOUDFLARE_API_TOKEN,
  CLOUDFLARE_ACCOUNT_ID: ACCOUNT,
  ...extra,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), 'epmusic-setup-'));
  cpSync(path.join(REPO, 'tests', 'unit', 'fixtures', 'wrangler.unpatched.jsonc'), path.join(dir, 'wrangler.jsonc'));
  cpSync(path.join(REPO, 'migrations'), path.join(dir, 'migrations'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const read = (f: string) => readFileSync(path.join(dir, f), 'utf8');

function harness(world: World, runnerOpts = {}) {
  const f = createFakeFetch(world);
  const runner = createStubRunner(world, runnerOpts);
  const out: string[] = [];
  return { ...f, runner, out, world };
}

async function setup(env: Record<string, string>, argv: string[], world: World, secretsToMask: string[] = []) {
  const h = harness(world);
  const log = createLogger({ out: (s: string) => h.out.push(s), err: (s: string) => h.out.push(s), secrets: secretsToMask });
  const res = await runSetup({ argv, env, deps: { fetch: h.fetch, runner: h.runner, cwd: dir, log } });
  return { ...res, ...h, log };
}

describe('wrangler.jsonc patch', () => {
  const original = readFileSync(path.join(REPO, 'tests', 'unit', 'fixtures', 'wrangler.unpatched.jsonc'), 'utf8');
  const ids = { d1Id: '11111111-2222-3333-4444-555555555555', kvId: 'abcdef0123456789abcdef0123456789' };
  const commentsOf = (t: string) => t.split('\n').filter((l) => l.trim().startsWith('//')).map((l) => l.trim());

  it('replaces the placeholder id, pins SESSION, and keeps every comment', () => {
    expect(original).toContain(D1_PLACEHOLDER);
    const { text, changes } = patchWranglerConfig(original, ids);
    expect(text).not.toContain(D1_PLACEHOLDER);
    for (const c of commentsOf(original)) expect(commentsOf(text)).toContain(c);
    const cfg = parseJsonc(text);
    expect(cfg.d1_databases[0]).toMatchObject({ binding: 'DB', database_name: 'epmusic', database_id: ids.d1Id, migrations_dir: 'migrations' });
    expect(cfg.kv_namespaces).toEqual([{ binding: 'SESSION', id: ids.kvId }]);
    expect(cfg.r2_buckets).toEqual([{ binding: 'DELIVERABLES', bucket_name: 'epmusic-deliverables' }]);
    expect(changes).toHaveLength(2);
    // Everything before the edits is byte-identical.
    expect(text.startsWith(original.slice(0, original.indexOf(D1_PLACEHOLDER)))).toBe(true);
  });

  it('a second patch is a no-op', () => {
    const first = patchWranglerConfig(original, ids);
    const second = patchWranglerConfig(first.text, ids);
    expect(second.text).toBe(first.text);
    expect(second.changes).toEqual([]);
  });

  it('updates a stale id and handles a trailing comma, block comments and slashes inside strings', () => {
    const odd = `{
  /* block */ "name": "x", // trailing
  "note": "https://example.test//not-a-comment",
  "d1_databases": [ { "binding": "DB", "database_id": "old-id", }, ],
  "kv_namespaces": [
    // keep me
    { "binding": "OTHER", "id": "zzz" },
    { "binding": "SESSION", "id": "stale" },
  ],
}
`;
    const { text } = patchWranglerConfig(odd, ids);
    expect(text).toContain('// keep me');
    expect(text).toContain('/* block */');
    expect(text).toContain('"https://example.test//not-a-comment"');
    const cfg = parseJsonc(text);
    expect(cfg.d1_databases[0].database_id).toBe(ids.d1Id);
    expect(cfg.kv_namespaces).toEqual([{ binding: 'OTHER', id: 'zzz' }, { binding: 'SESSION', id: ids.kvId }]);
    expect(patchWranglerConfig(text, ids).text).toBe(text);
  });

  it('adds SESSION to an existing kv_namespaces array, and an id to an id-less SESSION entry', () => {
    const a = patchWranglerConfig(`{ "d1_databases": [{ "binding": "DB", "database_id": "x" }], "kv_namespaces": [ { "binding": "OTHER", "id": "q" } ] }`, ids).text;
    expect(parseJsonc(a).kv_namespaces).toEqual([{ binding: 'SESSION', id: ids.kvId }, { binding: 'OTHER', id: 'q' }]);
    const b = patchWranglerConfig(`{ "d1_databases": [{ "binding": "DB", "database_id": "x" }], "kv_namespaces": [ { "binding": "SESSION" } ] }`, ids).text;
    expect(parseJsonc(b).kv_namespaces).toEqual([{ binding: 'SESSION', id: ids.kvId }]);
  });

  it('rejects ids that are not what Cloudflare issues, and reports the config state', () => {
    expect(() => patchWranglerConfig(original, { d1Id: 'not-a-uuid', kvId: ids.kvId })).toThrow();
    expect(() => patchWranglerConfig(original, { d1Id: ids.d1Id, kvId: 'short' })).toThrow();
    expect(wranglerConfigState(original)).toEqual({ d1Id: D1_PLACEHOLDER, kvId: null, placeholder: true });
    expect(wranglerConfigState(patchWranglerConfig(original, ids).text)).toEqual({ d1Id: ids.d1Id, kvId: ids.kvId, placeholder: false });
  });
});

describe('cf-setup: get-or-create is idempotent', () => {
  it('creates everything on the first run and nothing on the second', async () => {
    const world = newWorld();
    const env = baseEnv({ ...SECRETS, ACCESS_ALLOWED_EMAILS: 'owner@example.test', OWNER_EMAIL: 'owner@example.test', DOWNLOAD_LINK_DAYS: '30' });
    const first = await setup(env, [], world);
    expect(first.exitCode).toBe(0);
    const status = Object.fromEntries(first.report.map((r: { step: string; status: string }) => [r.step, r.status]));
    expect(status).toMatchObject({ verify: 'done', d1: 'created', r2: 'created', kv: 'created', subdomain: 'reused', patch: 'updated', migrate: 'done', turnstile: 'created', access: 'created', secrets: 'done' });
    expect(world.d1).toHaveLength(1);
    expect(world.buckets).toEqual([{ name: 'epmusic-deliverables' }]);
    expect(world.kv).toHaveLength(1);
    expect(world.widgets).toHaveLength(1);
    expect(world.apps).toHaveLength(1);
    expect(world.policies).toHaveLength(1);
    expect(parseJsonc(read('wrangler.jsonc')).d1_databases[0].database_id).toBe(world.d1[0].uuid);
    expect(parseJsonc(read('wrangler.jsonc')).kv_namespaces[0].id).toBe(world.kv[0].id);
    const signing = world.worker!.DOWNLOAD_SIGNING_KEY;
    expect(signing).toBe(SECRETS.DOWNLOAD_SIGNING_KEY);

    // Second run: the same account, the patched file, no signing key in env.
    const patched = read('wrangler.jsonc');
    const envNoKey = { ...env };
    delete (envNoKey as Record<string, string | undefined>).DOWNLOAD_SIGNING_KEY;
    const second = await setup(envNoKey, [], world);
    expect(second.exitCode).toBe(0);
    const status2 = Object.fromEntries(second.report.map((r: { step: string; status: string }) => [r.step, r.status]));
    expect(status2).toMatchObject({ d1: 'reused', r2: 'reused', kv: 'reused', patch: 'reused', migrate: 'reused', turnstile: 'reused', access: 'reused' });
    // Nothing was created: no POST to a resource collection, nothing deleted, same counts.
    const creates = second.calls.filter((c: { method: string }) => c.method === 'POST' || c.method === 'DELETE');
    expect(creates).toEqual([]);
    expect(world.d1).toHaveLength(1);
    expect(world.kv).toHaveLength(1);
    expect(world.widgets).toHaveLength(1);
    expect(world.apps).toHaveLength(1);
    expect(read('wrangler.jsonc')).toBe(patched);
    // The existing download signing key was kept (rotating it would invalidate every emailed link).
    expect(world.worker!.DOWNLOAD_SIGNING_KEY).toBe(signing);
    expect(second.world.wrangler.filter((w) => w.args.includes('DOWNLOAD_SIGNING_KEY'))).toHaveLength(1);
  });

  it('generates a download signing key only when none is set, with at least 32 bytes', async () => {
    const world = newWorld();
    await setup(baseEnv(), ['--only', 'secrets'], world);
    const key = world.worker!.DOWNLOAD_SIGNING_KEY;
    expect(new TextEncoder().encode(key).length).toBeGreaterThanOrEqual(32);
    await setup(baseEnv(), ['--only', 'secrets'], world);
    expect(world.worker!.DOWNLOAD_SIGNING_KEY).toBe(key);
  });

  it('never creates a public bucket and warns when one is public, without changing it', async () => {
    const world = newWorld({ buckets: [{ name: 'epmusic-deliverables' }], r2Public: true });
    const r = await setup(baseEnv(), ['--only', 'r2'], world);
    expect(r.exitCode).toBe(1);
    expect(r.report.find((x: { step: string }) => x.step === 'r2')?.status).toBe('warn');
    expect(r.calls.some((c: { method: string }) => c.method !== 'GET')).toBe(false);
    const creates = (await setup(baseEnv(), ['--only', 'r2'], newWorld())).calls.filter((c: { method: string }) => c.method === 'POST');
    expect(creates).toHaveLength(1);
    expect(creates[0].body).toEqual({ name: 'epmusic-deliverables' });
  });

  it('skips the optional steps with a clear message when the token lacks the permission', async () => {
    const world = newWorld({ deny: ['/challenges', '/access'] });
    const r = await setup(baseEnv({ ACCESS_ALLOWED_EMAILS: 'owner@example.test', SITE_URL: 'https://epmusic.fake-sub.workers.dev' }), ['--only', 'turnstile,access'], world);
    expect(r.exitCode).toBe(0);
    const by = Object.fromEntries(r.report.map((x: { step: string; status: string; detail?: string }) => [x.step, x]));
    expect(by.turnstile.status).toBe('skipped');
    expect(by.access.status).toBe('skipped');
    expect(by.turnstile.detail).toMatch(/lacks the permission/);
  });

  it('skips Turnstile when real keys were supplied, and Access when no emails were given', async () => {
    const r = await setup(baseEnv({ PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAA-real', TURNSTILE_SECRET_KEY: '0x4AAAA-real-secret' }), ['--only', 'turnstile,access'], newWorld());
    expect(r.world.widgets).toEqual([]);
    expect(r.report.map((x: { status: string }) => x.status)).toEqual(['done', 'skipped', 'skipped']);
  });

  it('stops after a failing core step and exits non-zero', async () => {
    const world = newWorld({ deny: ['/d1'] });
    const r = await setup(baseEnv(), [], world);
    expect(r.exitCode).toBe(1);
    expect(r.report.map((x: { step: string }) => x.step)).toEqual(['verify', 'd1']);
    expect(r.world.wrangler).toEqual([]);
  });

  it('--only runs the named step plus verify, in the fixed order', () => {
    expect(selectSteps(parseArgs(['--only', 'secrets,d1']).flags)).toEqual(['verify', 'd1', 'secrets']);
    expect(parseArgs(['--only', 'nope']).errors[0]).toMatch(/unknown step/);
    expect(parseArgs(['--wat']).errors[0]).toMatch(/unknown argument/);
  });

  it('refuses to apply migrations while the placeholder id is still in wrangler.jsonc', async () => {
    const r = await setup(baseEnv(), ['--only', 'migrate'], newWorld());
    expect(r.exitCode).toBe(1);
    expect(r.world.wrangler).toEqual([]);
  });
});

describe('cf-setup --dry-run', () => {
  it('makes no network call, runs no wrangler and writes no file', async () => {
    const fetchSpy = vi.fn(() => { throw new Error('network call in dry run'); });
    const runner = { run: vi.fn(() => { throw new Error('wrangler call in dry run'); }) };
    const writes: string[] = [];
    const fs = {
      existsSync, readdirSync,
      readFileSync: (f: string, e: string) => readFileSync(f, e as BufferEncoding),
      writeFileSync: (f: string) => { writes.push(f); throw new Error('write in dry run'); },
    };
    const lines: string[] = [];
    const log = createLogger({ out: (s: string) => lines.push(s), err: (s: string) => lines.push(s) });
    const before = read('wrangler.jsonc');
    const res = await runSetup({
      argv: ['--dry-run'],
      env: baseEnv({ ...SECRETS, ACCESS_ALLOWED_EMAILS: 'owner@example.test' }),
      deps: { fetch: fetchSpy, runner, fs, cwd: dir, log },
    });
    expect(res.exitCode).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(runner.run).not.toHaveBeenCalled();
    expect(writes).toEqual([]);
    expect(read('wrangler.jsonc')).toBe(before);
    expect(existsSync(path.join(dir, '.env.preview'))).toBe(false);
    const text = lines.join('\n');
    for (const step of ['verify', 'd1', 'r2', 'kv', 'patch', 'migrate', 'turnstile', 'access', 'secrets']) expect(text).toContain(`[${step}]`);
    expect(text).toContain('0004_rate_limits.sql');
    expect(text).toContain('0005_reports.sql');
    expect(text).toContain('0006_perusal_musical.sql');
    expect(text).toContain('0008_checkout_answers.sql');
    expect(text).toContain('local placeholder');
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
  });

  it('still fails on missing credentials, after printing the plan', async () => {
    const lines: string[] = [];
    const log = createLogger({ out: (s: string) => lines.push(s), err: (s: string) => lines.push(s) });
    const res = await runSetup({ argv: ['--dry-run'], env: {}, deps: { cwd: dir, log, fetch: vi.fn() } });
    expect(res.exitCode).toBe(1);
    expect(lines.join('\n')).toMatch(/CLOUDFLARE_API_TOKEN is not set/);
  });
});

describe('secrets never appear in logs or argv', () => {
  it('cf-setup: values go to wrangler on stdin only, and the log is clean', async () => {
    const world = newWorld();
    const env = baseEnv({ ...SECRETS, ACCESS_ALLOWED_EMAILS: 'owner@example.test', SITE_URL: 'https://epmusic.fake-sub.workers.dev' });
    const r = await setup(env, [], world, Object.values(SECRETS));
    expect(r.exitCode).toBe(0);
    const captured = [world.widgets[0].secret, world.worker!.DOWNLOAD_SIGNING_KEY];
    expect(captured[0]).toBeTruthy();
    expect(world.worker!.TURNSTILE_SECRET_KEY).toBe(world.widgets[0].secret);

    const everything = r.out.join('\n') + r.log.lines.join('\n');
    const allSecrets = [...Object.values(SECRETS), ...captured];
    for (const s of allSecrets) {
      expect(everything).not.toContain(s);
      // Not in any wrangler argv, and not in any Cloudflare request URL.
      for (const w of world.wrangler) expect(w.args.join(' ')).not.toContain(s);
    }
    // The values did reach wrangler, on stdin.
    const put = (name: string) => world.wrangler.find((w) => w.args[0] === 'secret' && w.args[2] === name)?.input;
    expect(put('STRIPE_SECRET_KEY')).toBe(SECRETS.STRIPE_TEST_SECRET_KEY);
    expect(put('STRIPE_WEBHOOK_SECRET')).toBe(SECRETS.STRIPE_TEST_WEBHOOK_SECRET);
    expect(put('RESEND_API_KEY')).toBe(SECRETS.RESEND_API_KEY);
    expect(put('TURNSTILE_SECRET_KEY')).toBe(world.widgets[0].secret);
    // The API token travels only in the Authorization header of the fake fetch (never logged).
    expect(everything).not.toContain(SECRETS.CLOUDFLARE_API_TOKEN);
    // argv holds names only.
    for (const w of world.wrangler.filter((x) => x.args[0] === 'secret')) expect(w.args).toEqual(['secret', 'put', w.args[2], '--name', 'epmusic', '-c', 'wrangler.jsonc']);
  });

  it('the logger masks registered values and anything shaped like a key', () => {
    const lines: string[] = [];
    const log = createLogger({ out: (s: string) => lines.push(s), secrets: ['plain-secret-value'] });
    log.log('a plain-secret-value b sk_test_abcdef123456 c whsec_abcdef123456 d re_abcdef1234567890 e sk_live_abcdef123456');
    log.addSecret('late-secret-value');
    log.log('x late-secret-value y');
    expect(lines.join('\n')).not.toMatch(/plain-secret-value|late-secret-value|abcdef123456/);
  });

  it('a failing wrangler call does not echo the value it was given', async () => {
    const world = newWorld();
    const h = harness(world, { failOn: ['secret put'] });
    const lines: string[] = [];
    const log = createLogger({ out: (s: string) => lines.push(s), err: (s: string) => lines.push(s) });
    const r = await runSetup({ argv: ['--only', 'secrets'], env: baseEnv(SECRETS), deps: { fetch: h.fetch, runner: h.runner, cwd: dir, log } });
    expect(r.exitCode).toBe(1);
    for (const v of Object.values(SECRETS)) expect(lines.join('\n')).not.toContain(v);
  });
});

describe('cf-setup refuses live mode and bad input', () => {
  it('refuses STRIPE_LIVE_ALLOWED and any live key before touching anything', async () => {
    const a = await setup(baseEnv({ STRIPE_LIVE_ALLOWED: 'true' }), [], newWorld());
    expect(a.exitCode).toBe(1);
    expect(a.calls).toEqual([]);
    const b = await setup(baseEnv({ SOME_OTHER_NAME: 'sk_live_FAKE0123456789abcdef' }), ['--dry-run'], newWorld());
    expect(b.exitCode).toBe(1);
    expect(b.calls).toEqual([]);
    expect(b.out.join('\n')).not.toContain('sk_live_FAKE');
  });

  it('never writes a non-test Stripe key or a placeholder Access value as a secret', async () => {
    const world = newWorld();
    const r = await setup(
      baseEnv({ STRIPE_SECRET_KEY: 'sk_live_FAKE0123456789abcdef', ACCESS_TEAM_DOMAIN: 'your-team.cloudflareaccess.com', ACCESS_AUD: 'replace-with-the-access-application-aud-tag' }),
      ['--only', 'secrets'], newWorld(), []);
    expect(r.exitCode).toBe(1);
    expect(world.wrangler).toEqual([]);
    expect(r.world.wrangler.map((w: { args: string[] }) => w.args[2])).not.toContain('STRIPE_SECRET_KEY');
    expect(r.world.wrangler.map((w: { args: string[] }) => w.args[2])).not.toContain('ACCESS_AUD');
    expect(r.world.wrangler.map((w: { args: string[] }) => w.args[2])).not.toContain('ACCESS_TEAM_DOMAIN');
  });

  it('never sets STRIPE_LIVE_ALLOWED', async () => {
    const r = await setup(baseEnv({ ...SECRETS, OWNER_EMAIL: 'o@example.test', EMAIL_FROM: 'EPmusic <orders@example.test>', DOWNLOAD_LINK_DAYS: '14' }), [], newWorld());
    expect(r.world.wrangler.map((w: { args: string[] }) => w.args[2])).not.toContain('STRIPE_LIVE_ALLOWED');
    expect(r.world.worker!.DOWNLOAD_LINK_DAYS).toBe('14');
    expect(r.world.worker!.SITE_URL).toBe('https://epmusic.fake-sub.workers.dev');
  });

  it('records only non-secret values in .env.preview', async () => {
    const r = await setup(baseEnv({ ...SECRETS, ACCESS_ALLOWED_EMAILS: 'owner@example.test' }), [], newWorld());
    const text = read('.env.preview');
    const kv = parseDotenv(text);
    expect(Object.keys(kv).sort()).toEqual(['ACCESS_AUD', 'ACCESS_TEAM_DOMAIN', 'PUBLIC_TURNSTILE_SITE_KEY', 'SITE_URL']);
    expect(text).not.toContain(r.world.widgets[0].secret);
    for (const v of Object.values(SECRETS)) expect(text).not.toContain(v);
  });
});

describe('stripe-setup', () => {
  const sEnv = (extra: Record<string, string> = {}) => baseEnv({ STRIPE_TEST_SECRET_KEY: SECRETS.STRIPE_TEST_SECRET_KEY, SITE_URL: 'https://epmusic.fake-sub.workers.dev', ...extra });
  async function stripeRun(env: Record<string, string>, argv: string[], world: World, opts = {}) {
    const h = harness(world, opts);
    const log = createLogger({ out: (s: string) => h.out.push(s), err: (s: string) => h.out.push(s) });
    const res = await runStripeSetup({ argv, env, deps: { fetch: h.fetch, runner: h.runner, cwd: dir, log } });
    return { ...res, ...h };
  }

  it('refuses an sk_live_ key before any call', async () => {
    const world = newWorld();
    for (const env of [
      sEnv({ STRIPE_TEST_SECRET_KEY: 'sk_live_FAKE0123456789abcdef' }),
      sEnv({ STRIPE_TEST_SECRET_KEY: 'rk_live_FAKE0123456789abcdef' }),
      sEnv({ STRIPE_TEST_SECRET_KEY: 'rk_test_FAKE0123456789abcdef' }),
      sEnv({ STRIPE_TEST_SECRET_KEY: '' }),
    ]) {
      for (const argv of [[], ['--dry-run'], ['--rotate']]) {
        const r = await stripeRun(env, argv, world);
        expect(r.exitCode).toBe(1);
        expect(r.calls).toEqual([]);
        expect(world.wrangler).toEqual([]);
        expect(r.out.join('\n')).not.toContain('sk_live_FAKE');
      }
    }
    // A test key does not excuse a live key elsewhere in the environment.
    const r = await stripeRun(sEnv({ OTHER: 'sk_live_FAKE0123456789abcdef' }), [], world);
    expect(r.exitCode).toBe(1);
    expect(r.calls).toEqual([]);
  });

  it('creates the endpoint with exactly the seven events and pipes the secret into wrangler', async () => {
    const world = newWorld();
    const r = await stripeRun(sEnv(), [], world);
    expect(r.exitCode).toBe(0);
    expect(r.outcome).toBe('created');
    expect(world.stripeEndpoints).toHaveLength(1);
    const e = world.stripeEndpoints[0];
    expect(e.url).toBe('https://epmusic.fake-sub.workers.dev/api/webhook');
    expect([...e.enabled_events].sort()).toEqual([...WEBHOOK_EVENTS].sort());
    expect(WEBHOOK_EVENTS).toEqual([
      'checkout.session.completed', 'checkout.session.async_payment_succeeded', 'checkout.session.async_payment_failed',
      'checkout.session.expired', 'charge.refunded', 'invoice.paid', 'invoice.voided', 'invoice.marked_uncollectible',
    ]);
    const put = world.wrangler.find((w) => w.args[2] === 'STRIPE_WEBHOOK_SECRET')!;
    expect(put.input).toBe(e.secret);
    expect(put.args.join(' ')).not.toContain(e.secret!);
    expect(r.out.join('\n')).not.toContain(e.secret!);
    expect(r.out.join('\n')).not.toContain(SECRETS.STRIPE_TEST_SECRET_KEY);
  });

  it('is idempotent: a second run creates nothing and changes nothing', async () => {
    const world = newWorld();
    await stripeRun(sEnv(), [], world);
    world.worker = { STRIPE_WEBHOOK_SECRET: 'x' }; // the Worker has the secret
    const putsBefore = world.wrangler.length;
    const r = await stripeRun(sEnv(), [], world);
    expect(r.exitCode).toBe(0);
    expect(r.outcome).toBe('reused');
    expect(r.calls.filter((c) => c.method !== 'GET' && c.url.includes('stripe'))).toEqual([]);
    expect(world.stripeEndpoints).toHaveLength(1);
    expect(world.wrangler).toHaveLength(putsBefore);
  });

  it('with an unknown signing secret it stops and asks for --rotate; --rotate replaces the endpoint', async () => {
    const world = newWorld({ stripeEndpoints: [{ id: 'we_old', url: 'https://epmusic.fake-sub.workers.dev/api/webhook', enabled_events: [...WEBHOOK_EVENTS], status: 'enabled', secret: 'whsec_old' }], worker: {} });
    const stop = await stripeRun(sEnv(), [], world);
    expect(stop.exitCode).toBe(3);
    expect(world.stripeEndpoints.map((e) => e.id)).toEqual(['we_old']);
    expect(world.wrangler).toEqual([]);
    expect(stop.out.join('\n')).toMatch(/--rotate/);

    const rot = await stripeRun(sEnv(), ['--rotate'], world);
    expect(rot.exitCode).toBe(0);
    expect(rot.outcome).toBe('rotated');
    expect(world.stripeEndpoints).toHaveLength(1);
    expect(world.stripeEndpoints[0].id).not.toBe('we_old');
    expect(world.wrangler.find((w) => w.args[2] === 'STRIPE_WEBHOOK_SECRET')!.input).toBe(world.stripeEndpoints[0].secret);
    // The new secret is stored before the old endpoint is deleted.
    const order = rot.calls.map((c) => `${c.method} ${c.url.split('/v1/')[1] ?? ''}`.split('?')[0]);
    expect(order.indexOf('POST webhook_endpoints')).toBeLessThan(order.findIndex((o) => o.startsWith('DELETE')));
  });

  it('does not delete the old endpoint when the new secret could not be stored', async () => {
    const world = newWorld({ stripeEndpoints: [{ id: 'we_old', url: 'https://epmusic.fake-sub.workers.dev/api/webhook', enabled_events: [...WEBHOOK_EVENTS], status: 'enabled' }], worker: {} });
    const r = await stripeRun(sEnv(), ['--rotate'], world, { failOn: ['secret put'] });
    expect(r.exitCode).toBe(1);
    expect(world.stripeEndpoints.some((e) => e.id === 'we_old')).toBe(true);
    expect(r.calls.some((c) => c.method === 'DELETE')).toBe(false);
  });

  it('fixes an endpoint that has the wrong events; a known secret needs no rotation', async () => {
    const world = newWorld({ stripeEndpoints: [{ id: 'we_1', url: 'https://epmusic.fake-sub.workers.dev/api/webhook', enabled_events: ['charge.refunded', 'customer.created'], status: 'enabled' }] });
    const r = await stripeRun(sEnv({ STRIPE_TEST_WEBHOOK_SECRET: SECRETS.STRIPE_TEST_WEBHOOK_SECRET }), [], world);
    expect(r.exitCode).toBe(0);
    expect(r.outcome).toBe('updated');
    expect([...world.stripeEndpoints[0].enabled_events].sort()).toEqual([...WEBHOOK_EVENTS].sort());
    expect(world.wrangler).toEqual([]);
  });

  it('adds checkout.session.expired to an existing endpoint made before C-12, without the secret or a rotation', async () => {
    const before = WEBHOOK_EVENTS.filter((e) => e !== 'checkout.session.expired');
    expect(before).toHaveLength(7);
    const world = newWorld({ stripeEndpoints: [{ id: 'we_1', url: 'https://epmusic.fake-sub.workers.dev/api/webhook', enabled_events: before, status: 'enabled' }], worker: { STRIPE_WEBHOOK_SECRET: 'x' } });
    const r = await stripeRun(sEnv(), [], world);
    expect(r.exitCode).toBe(0);
    expect(r.outcome).toBe('updated');
    expect(world.stripeEndpoints).toHaveLength(1);
    expect(world.stripeEndpoints[0].id).toBe('we_1');
    expect(world.stripeEndpoints[0].enabled_events).toContain('checkout.session.expired');
    expect(world.wrangler).toEqual([]);
  });

  it('will not create an endpoint it cannot store the secret for', async () => {
    const r = await stripeRun(sEnv({ CLOUDFLARE_API_TOKEN: '', CLOUDFLARE_ACCOUNT_ID: '' }), [], newWorld());
    expect(r.exitCode).toBe(1);
    expect(r.calls.filter((c) => c.method !== 'GET')).toEqual([]);
  });

  it('--dry-run makes no call and writes nothing', async () => {
    const world = newWorld();
    const r = await stripeRun(sEnv(), ['--dry-run'], world);
    expect(r.exitCode).toBe(0);
    expect(r.calls).toEqual([]);
    expect(world.wrangler).toEqual([]);
    expect(r.out.join('\n')).toContain('checkout.session.async_payment_failed');
  });

  it('needs an https, non-local SITE_URL', () => {
    expect(webhookUrl('https://epmusic.x.workers.dev/')).toBe('https://epmusic.x.workers.dev/api/webhook');
    for (const bad of ['', 'http://epmusic.x.workers.dev', 'https://localhost:8788', 'nonsense']) expect(webhookUrl(bad)).toBeNull();
  });
});

describe('deploy-preview', () => {
  const dEnv = (extra: Record<string, string> = {}) => baseEnv(extra);
  function prepare(): void {
    const { text } = patchWranglerConfig(read('wrangler.jsonc'), { d1Id: '11111111-2222-3333-4444-555555555555', kvId: 'abcdef0123456789abcdef0123456789' });
    writeFileSync(path.join(dir, 'wrangler.jsonc'), text);
  }
  async function deploy(env: Record<string, string>, argv: string[] = [], world = newWorld(), runnerOpts = {}) {
    const h = harness(world, runnerOpts);
    const builds: Record<string, string>[] = [];
    const log = createLogger({ out: (s: string) => h.out.push(s), err: (s: string) => h.out.push(s) });
    const res = await runDeployPreview({ argv, env, deps: { fetch: h.fetch, runner: h.runner, build: (e: Record<string, string>) => { builds.push(e); }, cwd: dir, log } });
    return { ...res, ...h, builds };
  }

  it('refuses when STRIPE_LIVE_ALLOWED is set, even to false', async () => {
    prepare();
    for (const v of ['true', 'false', '1']) {
      const r = await deploy(dEnv({ STRIPE_LIVE_ALLOWED: v }));
      expect(r.exitCode).toBe(1);
      expect(r.builds).toEqual([]);
      expect(r.world.wrangler).toEqual([]);
      expect(r.calls).toEqual([]);
    }
  });

  it('refuses when a live Stripe key is anywhere in the environment', async () => {
    prepare();
    for (const [name, value] of [['STRIPE_SECRET_KEY', 'sk_live_FAKE0123456789abcdef'], ['STRIPE_TEST_SECRET_KEY', 'rk_live_FAKE0123456789abcdef'], ['MISC', 'sk_live_FAKE0123456789abcdef'], ['PK', 'pk_live_FAKE0123456789abcdef']]) {
      const r = await deploy(dEnv({ [name]: value }));
      expect(r.exitCode, name).toBe(1);
      expect(r.builds).toEqual([]);
      expect(r.world.wrangler).toEqual([]);
      expect(r.out.join('\n')).not.toContain(value);
    }
    expect(liveModeProblems({ A: 'sk_test_abc12345' })).toEqual([]);
  });

  it('refuses a SITE_URL that is not a workers.dev host (the production host is an L-01 job)', async () => {
    prepare();
    const r = await deploy(dEnv({ SITE_URL: 'https://www.epmusic.com.au' }));
    expect(r.exitCode).toBe(1);
    expect(r.builds).toEqual([]);
  });

  it('refuses while wrangler.jsonc still has the placeholder id', async () => {
    const r = await deploy(dEnv());
    expect(r.exitCode).toBe(1);
    expect(r.builds).toEqual([]);
    expect(r.world.wrangler).toEqual([]);
  });

  it('unknown SITE_URL: builds, deploys, learns the URL, sets SITE_URL, then rebuilds and redeploys once', async () => {
    prepare();
    const r = await deploy(dEnv({ PUBLIC_TURNSTILE_SITE_KEY: '0x4AAAA-site' }));
    expect(r.exitCode).toBe(0);
    expect(r.url).toBe('https://epmusic.fake-sub.workers.dev');
    expect(r.builds).toHaveLength(2);
    expect(r.builds[0].SITE_URL).toBeUndefined();
    expect(r.builds[1].SITE_URL).toBe('https://epmusic.fake-sub.workers.dev');
    for (const b of r.builds) {
      expect(b.PREVIEW_NOINDEX).toBe('1');
      expect(b.PUBLIC_TURNSTILE_SITE_KEY).toBe('0x4AAAA-site');
      expect(Object.keys(b).filter((k) => /^(CLOUDFLARE_|STRIPE_|RESEND_)/.test(k))).toEqual([]);
    }
    const deploys = r.world.wrangler.filter((w) => w.args[0] === 'deploy');
    expect(deploys).toHaveLength(2);
    // Never `-c wrangler.jsonc`: the deploy must follow the adapter's redirect to dist/server.
    for (const d of deploys) expect(d.args).not.toContain('-c');
    const put = r.world.wrangler.find((w) => w.args[2] === 'SITE_URL')!;
    expect(put.input).toBe('https://epmusic.fake-sub.workers.dev');
    expect(parseDotenv(read('.env.preview')).SITE_URL).toBe('https://epmusic.fake-sub.workers.dev');
    expect(r.out.join('\n')).toMatch(/pnpm setup:stripe/);
    expect(r.out.join('\n')).not.toContain(SECRETS.CLOUDFLARE_API_TOKEN);
  });

  it('known SITE_URL that matches the deployment: one build, one deploy, no redundant secret write', async () => {
    prepare();
    const world = newWorld({ worker: { SITE_URL: 'https://epmusic.fake-sub.workers.dev' } });
    const r = await deploy(dEnv({ SITE_URL: 'https://epmusic.fake-sub.workers.dev' }), [], world);
    expect(r.exitCode).toBe(0);
    expect(r.builds).toHaveLength(1);
    expect(r.world.wrangler.filter((w) => w.args[0] === 'deploy')).toHaveLength(1);
    expect(r.world.wrangler.some((w) => w.args[0] === 'secret')).toBe(false);
  });

  it('--dry-run builds, uploads and contacts nothing', async () => {
    prepare();
    const r = await deploy(dEnv(), ['--dry-run']);
    expect(r.exitCode).toBe(0);
    expect(r.builds).toEqual([]);
    expect(r.calls).toEqual([]);
    expect(r.world.wrangler).toEqual([]);
    expect(existsSync(path.join(dir, '.env.preview'))).toBe(false);
  });

  it('parses the workers.dev URL from wrangler output', () => {
    expect(parseWorkersDevUrl('Deployed epmusic triggers (1.2 sec)\n  https://epmusic.fake-sub.workers.dev\nCurrent Version ID: x')).toBe('https://epmusic.fake-sub.workers.dev');
    expect(parseWorkersDevUrl('see https://dash.cloudflare.com and https://other.workers.dev and https://epmusic.me.workers.dev.')).toBe('https://epmusic.me.workers.dev');
    expect(parseWorkersDevUrl('nothing here')).toBeNull();
    const env = buildEnv({ A: '1', CLOUDFLARE_API_TOKEN: 'x', STRIPE_SECRET_KEY: 'y', TINA_TOKEN: 't' } as Record<string, string>);
    expect(env).toEqual({ A: '1', TINA_TOKEN: 't', PREVIEW_NOINDEX: '1' });
  });
});

describe('preview noindex switch', () => {
  const sitemapRobots = readFileSync(path.join(REPO, 'public', 'robots.txt'), 'utf8');

  function clientDir(): string {
    const c = path.join(dir, 'client');
    mkdirSync(c, { recursive: true });
    writeFileSync(path.join(c, 'robots.txt'), sitemapRobots);
    writeFileSync(path.join(c, '_headers'), '/_astro/*\n  Cache-Control: public, max-age=31536000, immutable\n');
    writeFileSync(path.join(c, 'sitemap-index.xml'), '<sitemapindex/>');
    writeFileSync(path.join(c, 'sitemap-0.xml'), '<urlset/>');
    writeFileSync(path.join(c, 'index.html'), '<html></html>');
    return c;
  }
  const snapshot = (c: string) => Object.fromEntries(readdirSync(c).map((f) => [f, readFileSync(path.join(c, f), 'utf8')]));

  it('detects previews: a workers.dev SITE_URL or PREVIEW_NOINDEX=1, nothing else', () => {
    expect(isPreviewBuild({ SITE_URL: 'https://epmusic.me.workers.dev' })).toBe(true);
    expect(isPreviewBuild({ PREVIEW_NOINDEX: '1' })).toBe(true);
    expect(isPreviewBuild({ SITE_URL: 'https://www.epmusic.com.au' })).toBe(false);
    expect(isPreviewBuild({ SITE_URL: 'https://workers.dev.evil.example' })).toBe(false);
    expect(isPreviewBuild({})).toBe(false);
    expect(isPreviewBuild({ PREVIEW_NOINDEX: '0', SITE_URL: 'https://www.epmusic.com.au' })).toBe(false);
  });

  it('production output is unchanged: nothing is written and robots.txt still points at the sitemap', () => {
    const c = clientDir();
    const before = snapshot(c);
    const writes = vi.fn();
    const fs = { existsSync, readFileSync, readdirSync, rmSync: writes, writeFileSync: writes };
    expect(applyPreviewOutput(c, { env: { SITE_URL: 'https://www.epmusic.com.au' }, fs })).toEqual([]);
    expect(applyPreviewOutput(c, { env: {}, fs })).toEqual([]);
    expect(writes).not.toHaveBeenCalled();
    expect(snapshot(c)).toEqual(before);
    expect(read('client/robots.txt')).toContain('Sitemap: https://www.epmusic.com.au/sitemap-index.xml');
    expect(read('client/robots.txt')).not.toMatch(/^Disallow: \/$/m);
    expect(read('client/_headers')).not.toContain('X-Robots-Tag');
  });

  it('preview output: Disallow /, X-Robots-Tag on every route, no sitemap, and nothing else changes', () => {
    const c = clientDir();
    const before = snapshot(c);
    const changed = applyPreviewOutput(c, { env: { SITE_URL: 'https://epmusic.me.workers.dev' } });
    expect(changed.length).toBeGreaterThanOrEqual(4);
    expect(read('client/robots.txt')).toBe(PREVIEW_ROBOTS);
    expect(read('client/robots.txt')).not.toContain('Sitemap');
    const headers = read('client/_headers');
    expect(headers).toContain('/_astro/*\n  Cache-Control: public, max-age=31536000, immutable');
    expect(headers).toContain(`/*\n  X-Robots-Tag: ${NOINDEX_VALUE}`);
    expect(existsSync(path.join(c, 'sitemap-index.xml'))).toBe(false);
    expect(existsSync(path.join(c, 'sitemap-0.xml'))).toBe(false);
    expect(read('client/index.html')).toBe(before['index.html']);
    // Idempotent.
    const after = snapshot(c);
    applyPreviewOutput(c, { env: { PREVIEW_NOINDEX: '1' } });
    expect(snapshot(c)).toEqual(after);
  });

  it('the Worker-side middleware adds the header and keeps status, body and other headers', async () => {
    const upstream = new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json', 'x-keep': '1' } });
    const res = await (onRequest as unknown as (c: unknown, n: () => Promise<Response>) => Promise<Response>)({}, async () => upstream);
    expect(res.status).toBe(201);
    expect(res.headers.get('x-robots-tag')).toBe(NOINDEX_VALUE);
    expect(res.headers.get('x-keep')).toBe('1');
    expect(await res.text()).toBe('{"ok":true}');
    // An immutable-header response (as from an assets fetch) is copied, not mutated.
    const frozen = Response.redirect('https://example.test/', 302);
    expect((await (onRequest as unknown as (c: unknown, n: () => Promise<Response>) => Promise<Response>)({}, async () => frozen)).headers.get('x-robots-tag')).toBe(NOINDEX_VALUE);
  });

  it('the integration only registers the middleware, and astro.config adds it only for previews', () => {
    const added: unknown[] = [];
    (previewNoindexIntegration().hooks['astro:config:setup'] as (a: unknown) => void)({ addMiddleware: (m: unknown) => added.push(m) });
    expect(added).toHaveLength(1);
    expect(String((added[0] as { entrypoint: string }).entrypoint)).toMatch(/src[\\/]lib[\\/]preview-noindex-middleware\.ts$/);
    const cfg = readFileSync(path.join(REPO, 'astro.config.mjs'), 'utf8');
    expect(cfg).toMatch(/\.\.\.\(preview\s*\?\s*\[previewNoindexIntegration\(\)\]\s*:\s*\[sitemap\(/);
    expect(readFileSync(path.join(REPO, 'scripts', 'build.mjs'), 'utf8')).toMatch(/if \(isPreviewBuild\(process\.env\)\)/);
  });

  it('the public robots.txt the production build ships is untouched', () => {
    expect(sitemapRobots).toContain('Sitemap: https://www.epmusic.com.au/sitemap-index.xml');
    expect(sitemapRobots).toContain('Disallow: /api/');
  });
});

describe('config and docs', () => {
  it('.env.example lists every variable the new scripts read', () => {
    const example = readFileSync(path.join(REPO, '.env.example'), 'utf8');
    for (const name of [
      'CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID', 'STRIPE_TEST_SECRET_KEY', 'STRIPE_TEST_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SECRET', 'RESEND_API_KEY', 'TURNSTILE_SECRET_KEY',
      'PUBLIC_TURNSTILE_SITE_KEY', 'SITE_URL', 'ACCESS_TEAM_DOMAIN', 'ACCESS_AUD', 'ACCESS_ALLOWED_EMAILS', 'ACCESS_APP_HOSTNAMES', 'OWNER_EMAIL', 'EMAIL_FROM', 'DOWNLOAD_LINK_DAYS',
      'DOWNLOAD_SIGNING_KEY', 'WORKERS_SUBDOMAIN', 'TURNSTILE_EXTRA_DOMAINS', 'PREVIEW_NOINDEX', 'STRIPE_WEBHOOK_API_VERSION', 'PUBLIC_TINA_CLIENT_ID', 'TINA_TOKEN',
    ]) expect(example, name).toMatch(new RegExp(`^#?\\s*${name}=`, 'm'));
    // No real-looking value anywhere in the example.
    expect(example).not.toMatch(/sk_live_|rk_live_/);
  });

  it('the package scripts exist and the runbook is linked from the build plan', () => {
    const pkg = JSON.parse(readFileSync(path.join(REPO, 'package.json'), 'utf8'));
    expect(pkg.scripts['setup:cloudflare']).toMatch(/^node (--[\w=-]+ )*scripts\/cf-setup\.mjs$/);
    expect(pkg.scripts['setup:stripe']).toMatch(/^node (--[\w=-]+ )*scripts\/stripe-setup\.mjs$/);
    expect(pkg.scripts['deploy:preview']).toMatch(/^node (--[\w=-]+ )*scripts\/deploy-preview\.mjs$/);
    expect(readFileSync(path.join(REPO, 'deliverables', 'F-build-plan.md'), 'utf8')).toContain('G-deploy-runbook.md');
    const runbook = readFileSync(path.join(REPO, 'deliverables', 'G-deploy-runbook.md'), 'utf8');
    for (const ev of WEBHOOK_EVENTS) expect(runbook).toContain(ev);
  });

  it('dotenv helpers keep comments and unrelated lines', () => {
    const next = updateDotenv('# c\nA=1\nB=2\n', { B: '3', C: '4' });
    expect(next).toBe('# c\nA=1\nB=3\nC=4\n');
    expect(updateDotenv('', { A: '1' })).toBe('A=1\n');
  });
});
