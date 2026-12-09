// Passkey sign-in on /manage/, end to end: a real Chromium with a virtual fingerprint reader (the DevTools WebAuthn
// emulation) on the BUILT page (dist/client, served by a tiny static server here), talking to the real /api/manage/*
// handlers on an emulated D1 database. Only the transport is replaced: each /api/manage/ request is handed to handleManage
// in this process and the answer (cookies included) is relayed. Turnstile and Resend are stubbed; the code email is read
// from the mailbox. Skipped when the site has not been built (npm run build) or Chromium cannot start.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { chromium, type Browser, type BrowserContext, type CDPSession, type Locator, type Page } from '@playwright/test';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildCatalogue } from '../../scripts/build-catalogue.mjs';
import type { Catalogue } from '../../src/lib/catalogue';
import { handleManage } from '../../src/lib/manage-handler';
import { resetDb } from './helpers/d1';
import { ADMIN, baseEnv, codeIn, mailbox, startHarness, type Harness } from './helpers/manage';

const DIST = resolve(__dirname, '../../dist/client');
const built = existsSync(join(DIST, 'manage/index.html'));
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
const catalogue = buildCatalogue(resolve(__dirname, '../..')) as Catalogue;

let harness: Harness;
let browser: Browser | null = null;
let server: Server;
let origin = '';
let box: ReturnType<typeof mailbox>;
let context: BrowserContext;
let page: Page;
let cdp: CDPSession;
let authenticatorId = '';

beforeAll(async () => {
  if (!built) return;
  harness = await startHarness();
  server = createServer((req, res) => {
    const path = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]!)).replace(/^(\.\.[/\\])+/, '');
    let file = join(DIST, path);
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, 'index.html');
    if (!existsSync(file)) { res.writeHead(404).end('not found'); return; }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://localhost:${(server.address() as { port: number }).port}`;
  try { browser = await chromium.launch(); } catch { browser = null; }
}, 120000);
afterAll(async () => {
  await browser?.close();
  await new Promise((ok) => server?.close(ok));
  await harness?.dispose();
});

beforeEach(async () => {
  if (!built || !browser) return;
  await resetDb(harness.db);
  box = mailbox();
  context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  page = await context.newPage();
  // The stubbed Turnstile script never fills its token; the real widget would. The Worker's check is stubbed to accept any token.
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      document.querySelector('.cf-turnstile')?.insertAdjacentHTML('beforeend', '<input type="hidden" name="cf-turnstile-response" value="tok">');
    });
  });
  await page.route('https://challenges.cloudflare.com/**', (r) => r.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  await page.route('**/api/manage/**', async (route) => {
    const req = route.request();
    const headers = new Headers(await req.allHeaders());
    headers.set('origin', origin);
    headers.set('cf-connecting-ip', '10.20.30.40');
    headers.delete('host');
    const method = req.method();
    const request = new Request(req.url(), { method, headers, body: method === 'GET' || method === 'HEAD' ? undefined : (() => { const b = req.postDataBuffer(); return b ? new Uint8Array(b) : undefined; })() });
    const res = await handleManage(request, baseEnv(harness, { SITE_URL: origin }), { fetch: box.fetch, catalogue });
    const out: Record<string, string> = {};
    res.headers.forEach((v, k) => { out[k] = v; });
    await route.fulfill({ status: res.status, headers: out, body: Buffer.from(await res.arrayBuffer()) });
  });
  cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  ({ authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  }));
});

const z = (name: string): Locator => page.locator(`[data-zone="${name}"]`);
const shown = (l: Locator) => l.waitFor({ state: 'visible', timeout: 15000 });
const gone = (l: Locator) => l.waitFor({ state: 'hidden', timeout: 15000 });
const textIs = (l: Locator, want: string | RegExp) => vi.waitFor(async () => {
  const t = (await l.textContent()) ?? '';
  typeof want === 'string' ? expect(t).toBe(want) : expect(t).toMatch(want);
}, { timeout: 15000 });
const sessionCookie = async () => (await context.cookies()).find((c) => c.name === '__Host-epm_manage');
const daysLeft = async () => ((await sessionCookie())!.expires - Date.now() / 1000) / 86400;

async function signInWithCode(trust: boolean) {
  await page.goto(`${origin}/manage/`);
  await page.locator('#mg-email').fill(ADMIN);
  await z('send-code').click();
  await vi.waitFor(() => expect(box.mails.length).toBeGreaterThan(0), { timeout: 15000 });
  await page.locator('#mg-code').fill(codeIn(box.mails.at(-1)!)!);
  if (trust) await page.locator('#mg-trust').check();
  await z('sign-in').click();
  await shown(z('app'));
}

describe.skipIf(!built)('passkey sign-in in a real browser', () => {
  it('add a passkey after an emailed code, then sign in with it, with no email', async (ctx) => {
    if (!browser) return ctx.skip();
    // 1. The usual way in, asking to keep this device signed in. The passkey button is offered on the sign-in page.
    await page.goto(`${origin}/manage/`);
    await shown(z('passkey-button'));
    await signInWithCode(true);
    expect(await daysLeft()).toBeGreaterThan(29);

    // 2. The page offers a passkey; adding it uses the (virtual) fingerprint reader.
    await shown(z('passkey-prompt'));
    await page.locator('[data-action="passkey-prompt-add"]').click();
    await textIs(z('passkeys-message'), 'Passkey added. Next time you can sign in with it.');
    await gone(z('passkey-prompt'));
    expect(await z('passkeys-list').locator('li').count()).toBe(1);
    expect(await z('passkeys-list').locator('li').first().textContent()).toContain('Not used yet');

    // 3. Signed out (cookie gone): the page tries the passkey by itself, and no email is sent.
    const mails = box.mails.length;
    await context.clearCookies();
    await page.reload();
    await shown(z('app'));
    await textIs(z('email'), ADMIN);
    expect(box.mails.length).toBe(mails);
    expect(await daysLeft()).toBeGreaterThan(29);
    await vi.waitFor(async () => expect(await z('passkeys-list').locator('li').first().textContent()).toContain('Last used'), { timeout: 15000 });

    // 4. After signing out, the button signs in too.
    await page.locator('[data-action="sign-out"]').click();
    await shown(z('signin'));
    await z('passkey-button').click();
    await shown(z('app'));
    expect(box.mails.length).toBe(mails);

    // 5. Removing the passkey asks first; then it no longer signs in.
    await z('passkeys-list').getByRole('button', { name: 'Remove' }).click();
    await shown(page.getByText('Remove this passkey? It will stop working straight away.'));
    await page.getByRole('button', { name: 'Yes, remove it' }).click();
    await textIs(z('passkeys-message'), 'Passkey removed.');
    await shown(z('passkeys-none'));
    await page.locator('[data-action="sign-out"]').click();
    await shown(z('signin'));
    await z('passkey-button').click();
    await textIs(z('passkey-error'), /No passkey was found on this device/);
    expect(await z('app').isHidden()).toBe(true);
  }, 90000);

  it('a code sign-in without the tick lasts 12 hours; "Not now" hides the offer; a refused fingerprint shows a calm message', async (ctx) => {
    if (!browser) return ctx.skip();
    await signInWithCode(false);
    expect(await daysLeft()).toBeLessThan(0.55);

    await shown(z('passkey-prompt'));
    await page.locator('[data-action="passkey-prompt-later"]').click();
    await gone(z('passkey-prompt'));
    await page.reload();
    await shown(z('app'));
    await shown(z('passkeys'));
    expect(await z('passkey-prompt').isHidden()).toBe(true);

    await cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: false });
    await page.locator('[data-action="passkey-add"]').click();
    await vi.waitFor(async () => expect(((await z('passkeys-error').textContent()) ?? '').length).toBeGreaterThan(0), { timeout: 15000 });
    expect(await z('passkeys-error').textContent()).toBe('That was cancelled. You can try again.');
    expect(await z('passkeys-list').locator('li').count()).toBe(0);
  }, 90000);
});
