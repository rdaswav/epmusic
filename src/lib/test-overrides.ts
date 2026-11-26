// Test-only base-URL overrides (C-10). They let the integration suite point the
// Worker at local mock servers for Stripe, Resend and Turnstile. Each one is
// honoured ONLY when the credential in use is itself a test credential, so a
// Worker holding a live key can never be redirected to another host:
//   STRIPE_API_BASE      only when STRIPE_SECRET_KEY starts with "sk_test_"
//   RESEND_API_BASE      only when RESEND_API_KEY starts with "re_test_" (see
//                        resendUrl in email.ts, which must stay import-free)
//   TURNSTILE_VERIFY_URL only when the secret is one of Cloudflare's three
//                        documented dummy secrets (1x/2x/3x + zeros + AA)
//   GITHUB_API_BASE      only when GITHUB_ISSUES_TOKEN starts with "gh_test_" (C-13; real GitHub
//                        tokens start ghp_, gho_, ghu_, ghs_, ghr_ or github_pat_)
// A real key never matches, so setting these in production is a no-op.
import Stripe from 'stripe';

export const TURNSTILE_DUMMY_SECRETS: readonly string[] = [
  '1x0000000000000000000000000000000AA',
  '2x0000000000000000000000000000000AA',
  '3x0000000000000000000000000000000AA',
];

/** Parses a base URL (http or https, no credentials). Null when unusable. */
function parseBase(v: unknown): URL | null {
  if (typeof v !== 'string' || !v.trim()) return null;
  try {
    const u = new URL(v.trim());
    return (u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password ? u : null;
  } catch {
    return null;
  }
}

export interface StripeEnv { STRIPE_API_BASE?: string }

/** Stripe client options for a key: host, port and protocol from STRIPE_API_BASE, only for sk_test_ keys. */
export function stripeBaseConfig(key: string, env: StripeEnv): Partial<Stripe.StripeConfig> {
  if (!key.startsWith('sk_test_')) return {};
  const u = parseBase(env.STRIPE_API_BASE);
  if (!u) return {};
  return {
    host: u.hostname,
    port: u.port || (u.protocol === 'https:' ? '443' : '80'),
    protocol: u.protocol === 'https:' ? 'https' : 'http',
  };
}

/** The one place the Worker constructs a Stripe client. */
export function createStripe(key: string, env: StripeEnv, f?: typeof fetch): Stripe {
  return new Stripe(key, {
    httpClient: Stripe.createFetchHttpClient(f),
    maxNetworkRetries: 1,
    ...stripeBaseConfig(key, env),
  });
}

/** Turnstile verify URL: TURNSTILE_VERIFY_URL only with a Cloudflare dummy secret, else the default. */
export function turnstileUrl(env: { TURNSTILE_SECRET_KEY?: unknown; TURNSTILE_VERIFY_URL?: unknown }, fallback: string): string {
  if (typeof env.TURNSTILE_SECRET_KEY !== 'string' || !TURNSTILE_DUMMY_SECRETS.includes(env.TURNSTILE_SECRET_KEY)) return fallback;
  const u = parseBase(env.TURNSTILE_VERIFY_URL);
  return u ? u.toString() : fallback;
}

export const GITHUB_API = 'https://api.github.com';
export const GITHUB_TEST_TOKEN_PREFIX = 'gh_test_';

/** GitHub API origin: GITHUB_API_BASE only with a "gh_test_" token, else api.github.com (no trailing slash). */
export function githubApiBase(env: { GITHUB_ISSUES_TOKEN?: unknown; GITHUB_API_BASE?: unknown }, fallback: string = GITHUB_API): string {
  if (typeof env.GITHUB_ISSUES_TOKEN !== 'string' || !env.GITHUB_ISSUES_TOKEN.trim().startsWith(GITHUB_TEST_TOKEN_PREFIX)) return fallback;
  const u = parseBase(env.GITHUB_API_BASE);
  return u ? (u.origin + u.pathname).replace(/\/+$/, '') : fallback;
}
