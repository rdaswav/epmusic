// Shared set-up for the /api/manage/* unit tests (C-16): Miniflare D1 + both R2 buckets, a mocked
// fetch for Turnstile and Resend that records every email, and a sign-in helper that reads the code
// from the recorded email, as a person would.
import { getPlatformProxy } from 'wrangler';
import type { Catalogue } from '../../../src/lib/catalogue';
import type { D1Database } from '../../../src/lib/db';
import { COOKIE_NAME } from '../../../src/lib/admin-auth';
import { handleManage, type ManageDeps, type ManageEnv } from '../../../src/lib/manage-handler';
import type { R2AdminBucket } from '../../../src/lib/r2';
import { TURNSTILE_VERIFY_URL } from '../../../src/lib/turnstile';

export const SITE = 'https://shop.example.test';
export const ADMIN = 'elisa@example.test';
export const OWNER = 'owner@example.test';
export const SECRET = 'manage-session-secret-0123456789-abcdefghij';
export const RESEND = 'https://api.resend.com/emails';

export interface Mail { to: string[]; subject: string; text: string; html: string }

export interface Harness {
  db: D1Database;
  deliverables: R2AdminBucket;
  samples: R2AdminBucket;
  dispose(): Promise<void>;
}

export async function startHarness(): Promise<Harness> {
  const proxy = await getPlatformProxy<{ DB: D1Database; DELIVERABLES: R2AdminBucket; SAMPLES: R2AdminBucket }>({ persist: false });
  return { db: proxy.env.DB, deliverables: proxy.env.DELIVERABLES, samples: proxy.env.SAMPLES, dispose: proxy.dispose };
}

export function mailbox() {
  const mails: Mail[] = [];
  const state = { turnstile: 'ok' as 'ok' | 'failed' | 'down', resend: 'ok' as 'ok' | 'fail' };
  const fetchMock: typeof globalThis.fetch = (async (url: unknown, init: RequestInit = {}) => {
    const u = String(url);
    if (u === TURNSTILE_VERIFY_URL) {
      if (state.turnstile === 'down') throw new Error('network');
      return new Response(JSON.stringify({ success: state.turnstile === 'ok' }));
    }
    if (u === RESEND) {
      if (state.resend === 'fail') return new Response('no', { status: 500 });
      mails.push(JSON.parse(String(init.body)) as Mail);
      return new Response(JSON.stringify({ id: 'em_1' }));
    }
    throw new Error(`unexpected fetch ${u}`);
  }) as typeof globalThis.fetch;
  return { mails, state, fetch: fetchMock };
}

export const codeIn = (m: Mail) => /sign-in code is (\d{6})/.exec(m.text)?.[1] ?? null;

export function baseEnv(h: Harness, over: Partial<ManageEnv> = {}): ManageEnv {
  return {
    DB: h.db, DELIVERABLES: h.deliverables, SAMPLES: h.samples,
    ADMIN_EMAILS: `${ADMIN}, ${OWNER.toUpperCase()}`, ADMIN_SESSION_SECRET: SECRET,
    TURNSTILE_SECRET_KEY: 'turnstile-secret', RESEND_API_KEY: 're_test_unit', SITE_URL: SITE,
    DOWNLOAD_SIGNING_KEY: 'download-signing-key-0123456789-abcdefghij', PRODUCT_LISTING_CACHE_SECONDS: '0',
    ...over,
  } as ManageEnv;
}

let ipCounter = 0;
export const freshIp = () => `10.9.${Math.floor(ipCounter / 250) % 250}.${ipCounter++ % 250}`;

export interface CallOptions {
  method?: string;
  body?: unknown;
  raw?: BodyInit;
  cookie?: string | null;
  origin?: string | null;
  contentType?: string | null;
  ip?: string;
  headers?: Record<string, string>;
}

/** One request through handleManage. JSON bodies by default; a same-origin Origin header unless told otherwise. */
export function call(env: ManageEnv, deps: ManageDeps, path: string, o: CallOptions = {}): Promise<Response> {
  const method = o.method ?? (o.body !== undefined || o.raw !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { 'cf-connecting-ip': o.ip ?? '10.0.0.1', ...(o.headers ?? {}) };
  if (method !== 'GET' && o.origin !== null) headers.origin = o.origin ?? SITE;
  if (o.cookie) headers.cookie = `${COOKIE_NAME}=${o.cookie}`;
  const ct = o.contentType === undefined ? (o.raw !== undefined ? 'application/octet-stream' : method === 'GET' ? null : 'application/json') : o.contentType;
  if (ct) headers['content-type'] = ct;
  const body = o.raw ?? (o.body !== undefined ? JSON.stringify(o.body) : method === 'GET' ? undefined : '{}');
  return handleManage(new Request(`${SITE}/api/manage/${path}`, { method, headers, body }), env, deps);
}

/** The session token from a Set-Cookie header, or null. */
export function cookieFrom(res: Response): string | null {
  const v = res.headers.get('set-cookie') ?? '';
  const m = new RegExp(`${COOKIE_NAME}=([^;]*)`).exec(v);
  return m && m[1] ? m[1] : null;
}

/** Login, read the code from the mailbox, verify. Returns the session token. */
export async function signIn(env: ManageEnv, deps: ManageDeps & { mails: Mail[] }, email = ADMIN): Promise<string> {
  const ip = freshIp();
  const login = await call(env, deps, 'login', { body: { email, 'cf-turnstile-response': 'tok' }, ip });
  if (login.status !== 200) throw new Error(`login ${login.status} ${await login.text()}`);
  const mail = [...deps.mails].reverse().find((m) => m.to[0] === email.toLowerCase());
  const code = mail ? codeIn(mail) : null;
  if (!code) throw new Error('no code email');
  const res = await call(env, deps, 'verify', { body: { email, code }, ip });
  const token = cookieFrom(res);
  if (res.status !== 200 || !token) throw new Error(`verify ${res.status} ${await res.text()}`);
  return token;
}

export const fixtureCatalogue = (base: Catalogue): Catalogue => structuredClone(base);
