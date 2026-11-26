import { describe, expect, it, vi } from 'vitest';
import { RESEND_URL, resendUrl, sendEmail } from '../../src/lib/email';
import { createStripe, githubApiBase, GITHUB_API, stripeBaseConfig, turnstileUrl, TURNSTILE_DUMMY_SECRETS } from '../../src/lib/test-overrides';
import { TURNSTILE_VERIFY_URL, verifyTurnstile } from '../../src/lib/turnstile';

const BASE = 'http://127.0.0.1:4555';

describe('STRIPE_API_BASE guard', () => {
  it('is honoured for sk_test_ keys', () => {
    expect(stripeBaseConfig('sk_test_abc', { STRIPE_API_BASE: BASE })).toEqual({ host: '127.0.0.1', port: '4555', protocol: 'http' });
    expect(stripeBaseConfig('sk_test_abc', { STRIPE_API_BASE: 'https://mock.local' })).toEqual({ host: 'mock.local', port: '443', protocol: 'https' });
  });
  it.each(['sk_live_abc', 'rk_live_abc', 'rk_test_abc', '', 'pk_test_abc'])('is ignored for key %j', (key) => {
    expect(stripeBaseConfig(key, { STRIPE_API_BASE: BASE })).toEqual({});
  });
  it.each([undefined, '', 'not a url', 'ftp://x.test', 'http://user:pw@x.test'])('ignores unusable base %j', (v) => {
    expect(stripeBaseConfig('sk_test_abc', { STRIPE_API_BASE: v })).toEqual({});
  });
  it('the client sends requests to the mock host for a test key, and to Stripe for a live key', async () => {
    const seen: string[] = [];
    const f = vi.fn(async (u: unknown) => {
      seen.push(String(u));
      return new Response('{"id":"cus_1","object":"customer"}', { headers: { 'content-type': 'application/json' } });
    });
    await createStripe('sk_test_abc', { STRIPE_API_BASE: BASE }, f as unknown as typeof fetch).customers.retrieve('cus_1');
    await createStripe('sk_live_abc', { STRIPE_API_BASE: BASE }, f as unknown as typeof fetch).customers.retrieve('cus_1');
    expect(seen[0]).toBe('http://127.0.0.1:4555/v1/customers/cus_1');
    expect(seen[1]).toBe('https://api.stripe.com/v1/customers/cus_1');
  });
});

describe('RESEND_API_BASE guard', () => {
  it('is honoured only for re_test_ keys', () => {
    expect(resendUrl({ RESEND_API_KEY: 're_test_x', RESEND_API_BASE: `${BASE}/resend/` })).toBe(`${BASE}/resend/emails`);
    expect(resendUrl({ RESEND_API_KEY: 're_test_x', RESEND_API_BASE: BASE })).toBe(`${BASE}/emails`);
  });
  it.each(['re_AbCdEfGh_0123456789abcdefghijkl', 're_testAbCd_0123456789abcdefghijkl', 'RE_TEST_x', '', undefined])(
    'is ignored for key %j',
    (key) => {
      expect(resendUrl({ RESEND_API_KEY: key, RESEND_API_BASE: BASE })).toBe(RESEND_URL);
    },
  );
  it.each([undefined, '', 'nope', 'file:///x', 'http://u:p@x.test'])('ignores unusable base %j', (v) => {
    expect(resendUrl({ RESEND_API_KEY: 're_test_x', RESEND_API_BASE: v })).toBe(RESEND_URL);
  });
  it('sendEmail posts to the mock for a test key and to Resend otherwise', async () => {
    const urls: string[] = [];
    const f = (async (u: unknown) => { urls.push(String(u)); return new Response('{}'); }) as typeof fetch;
    const msg = { to: 'a@b.test', subject: 's', html: 'h', text: 't' };
    await sendEmail({ RESEND_API_KEY: 're_test_x', RESEND_API_BASE: BASE }, msg, { idempotencyKey: 'k', fetch: f });
    await sendEmail({ RESEND_API_KEY: 're_realkey_abc', RESEND_API_BASE: BASE }, msg, { idempotencyKey: 'k', fetch: f });
    expect(urls).toEqual([`${BASE}/emails`, RESEND_URL]);
  });
});

describe('TURNSTILE_VERIFY_URL guard', () => {
  const URL_ = `${BASE}/turnstile/siteverify`;
  it.each(TURNSTILE_DUMMY_SECRETS)('is honoured for Cloudflare dummy secret %s', (secret) => {
    expect(turnstileUrl({ TURNSTILE_SECRET_KEY: secret, TURNSTILE_VERIFY_URL: URL_ }, TURNSTILE_VERIFY_URL)).toBe(URL_);
  });
  it.each(['0x4AAAAAAAreal-secret', '1x0000000000000000000000000000000AB', '', undefined])('is ignored for secret %j', (secret) => {
    expect(turnstileUrl({ TURNSTILE_SECRET_KEY: secret, TURNSTILE_VERIFY_URL: URL_ }, TURNSTILE_VERIFY_URL)).toBe(TURNSTILE_VERIFY_URL);
  });
  it('ignores an unusable URL', () => {
    expect(turnstileUrl({ TURNSTILE_SECRET_KEY: TURNSTILE_DUMMY_SECRETS[0], TURNSTILE_VERIFY_URL: 'junk' }, TURNSTILE_VERIFY_URL))
      .toBe(TURNSTILE_VERIFY_URL);
  });
  it('verifyTurnstile posts to the given url, default unchanged', async () => {
    const urls: string[] = [];
    const f = (async (u: unknown) => { urls.push(String(u)); return new Response('{"success":true}'); }) as typeof fetch;
    expect(await verifyTurnstile('s', 'tok', null, f)).toBe('ok');
    expect(await verifyTurnstile('s', 'tok', null, f, URL_)).toBe('ok');
    expect(urls).toEqual([TURNSTILE_VERIFY_URL, URL_]);
  });
});

describe('GITHUB_API_BASE guard', () => {
  it('is honoured only for gh_test_ tokens', () => {
    expect(githubApiBase({ GITHUB_ISSUES_TOKEN: 'gh_test_x', GITHUB_API_BASE: `${BASE}/github/` })).toBe(`${BASE}/github`);
    expect(githubApiBase({ GITHUB_ISSUES_TOKEN: ' gh_test_x', GITHUB_API_BASE: BASE })).toBe(BASE);
  });
  it.each(['ghp_abcdefghijklmnopqrstuvwxyz0123456789', 'github_pat_11ABC_xyz', 'gho_x', 'GH_TEST_x', 'gh_testx', '', undefined])(
    'is ignored for token %j',
    (token) => {
      expect(githubApiBase({ GITHUB_ISSUES_TOKEN: token, GITHUB_API_BASE: BASE })).toBe(GITHUB_API);
    },
  );
  it.each([undefined, '', 'junk', 'ftp://x.test', 'http://user:pw@x.test'])('ignores unusable base %j', (v) => {
    expect(githubApiBase({ GITHUB_ISSUES_TOKEN: 'gh_test_x', GITHUB_API_BASE: v })).toBe(GITHUB_API);
  });
});
