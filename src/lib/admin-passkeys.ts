// Passkey sign-in for the client administration: a fingerprint, face or device PIN instead of an emailed code.
// Built on the WebAuthn standard with @simplewebauthn/server (it checks the signature, the origin, the site name
// and that the person verified themselves on the device). What this file adds is who may use it and how often.
//
//   POST /api/manage/passkey/register/options   (signed in)  a challenge for the browser to sign
//   POST /api/manage/passkey/register/verify    (signed in)  stores the new passkey for the signed-in address
//   POST /api/manage/passkey/login/options      (no session) a challenge; no address needed (the passkey says who)
//   POST /api/manage/passkey/login/verify       (no session) checks it, then the same session cookie as the code, for 30 days
//   GET  /api/manage/passkeys                   (signed in)  this address's passkeys
//   POST /api/manage/passkeys/remove            (signed in)  {id}: the passkey stops working at once
//
// Rules: challenges are random, single use and live 5 minutes; a passkey only works for the site name it was
// made on; the address behind it must still be in ADMIN_EMAILS (re-read on every sign-in, so removing an
// address switches its passkeys off); user verification (fingerprint, face or PIN) is required, so a stolen,
// unlocked laptop with a passkey needs more than a click. A passkey is never created without a live session,
// so the emailed code stays the way to prove who you are on a new device.
import {
  generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse,
  type AuthenticationResponseJSON, type AuthenticatorTransport, type RegistrationResponseJSON,
} from '@simplewebauthn/server';
import {
  adminConfig, audit, fail, guardWrite, json, logLine, MANAGE_TEXT, normaliseEmail, notConfigured, readJson, startSession,
  TRUSTED_SESSION_TTL_SECONDS, type AdminConfig, type AdminEnv, type AuthDeps,
} from './admin-auth';
import type { D1Database } from './db';
import { b64urlDecode, b64urlEncode } from './links';
import { isLimited, recordHits, sha256Hex } from './rate-limit';

export const CHALLENGE_TTL_SECONDS = 5 * 60;
export const MAX_PASSKEYS_PER_ADDRESS = 10;
export const PASSKEY_LIMITS = { optionsPerIpHour: 60, verifyPerIpHour: 30 } as const;
const MAX_BODY_BYTES = 32 * 1024;
const RP_NAME = 'EPmusic';

export interface PasskeyView { id: string; name: string; createdAt: string; lastUsedAt: string | null }
interface PasskeyRow {
  credential_id: string; email: string; rp_id: string; public_key: string; counter: number; transports: string | null;
  device_type: string | null; backed_up: number; name: string; created_at: string; last_used_at: string | null; revoked_at: string | null;
}

const enc = new TextEncoder();
const view = (r: Pick<PasskeyRow, 'credential_id' | 'name' | 'created_at' | 'last_used_at'>): PasskeyView =>
  ({ id: r.credential_id, name: r.name, createdAt: r.created_at, lastUsedAt: r.last_used_at });

/** The site name and origin a passkey belongs to: the request's own, after guardWrite has checked its Origin header. */
function relyingParty(request: Request): { rpID: string; origin: string } {
  const origin = request.headers.get('origin') ?? new URL(request.url).origin;
  return { rpID: new URL(origin).hostname, origin };
}

/** A stable, opaque user handle for an address (a keyed hash, so it reveals nothing and never changes). */
async function userHandle(config: AdminConfig, email: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', config.key, enc.encode(`epmusic-manage-passkey-user.v1.${email}`)));
}

/** A short name for the device from the browser's User-Agent, so the list reads "Mac" and not a long id. */
export function deviceName(userAgent: string | null): string {
  const ua = userAgent ?? '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android phone or tablet';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows/i.test(ua)) return 'Windows computer';
  if (/CrOS/i.test(ua)) return 'Chromebook';
  if (/Linux/i.test(ua)) return 'Linux computer';
  return 'This device';
}

/** A name typed by the person: trimmed, control characters out, 60 characters at most. Empty gives the default. */
export function cleanName(v: unknown, fallback: string): string {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) : '';
  return s || fallback;
}

async function storeChallenge(db: D1Database, challenge: string, purpose: 'register' | 'login', email: string | null, now: Date): Promise<void> {
  await db.batch([
    db.prepare('DELETE FROM admin_passkey_challenges WHERE expires_at < ?').bind(new Date(now.getTime() - 3600 * 1000).toISOString()),
    db.prepare('INSERT INTO admin_passkey_challenges (challenge, purpose, email, created_at, expires_at, used_at) VALUES (?, ?, ?, ?, ?, NULL)')
      .bind(challenge, purpose, email, now.toISOString(), new Date(now.getTime() + CHALLENGE_TTL_SECONDS * 1000).toISOString()),
  ]);
}

/** Single use: true for exactly one caller, only while live, only for this purpose (and address, for a registration). */
async function useChallenge(db: D1Database, challenge: string, purpose: 'register' | 'login', email: string | null, now: Date): Promise<boolean> {
  const r = await db.prepare(
    `UPDATE admin_passkey_challenges SET used_at = ?
     WHERE challenge = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? AND (? IS NULL OR email = ?)`,
  ).bind(now.toISOString(), challenge, purpose, now.toISOString(), email, email).run();
  return (r.meta.changes ?? 0) === 1;
}

/** The challenge the browser signed, read from the response's clientDataJSON (it is checked again by the library). */
function challengeOf(response: unknown): string | null {
  const data = (response as { response?: { clientDataJSON?: unknown } } | null)?.response?.clientDataJSON;
  if (typeof data !== 'string' || data.length > 4096) return null;
  const bytes = b64urlDecode(data);
  if (!bytes) return null;
  try {
    const c = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as { challenge?: unknown };
    return typeof c.challenge === 'string' && c.challenge.length <= 200 ? c.challenge : null;
  } catch { return null; }
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const transportsOf = (v: string | null): AuthenticatorTransport[] | undefined => {
  if (!v) return undefined;
  try { const a = JSON.parse(v); return Array.isArray(a) ? (a.filter((x) => typeof x === 'string') as AuthenticatorTransport[]) : undefined; } catch { return undefined; }
};

/** Shared opening of the passkey POST routes: config, same origin and JSON, a small body. */
async function open(request: Request, env: AdminEnv): Promise<{ config: AdminConfig; body: Record<string, unknown> } | Response> {
  if (request.method !== 'POST') return fail('method', MANAGE_TEXT.method, 405, { allow: 'POST' });
  const config = await adminConfig(env);
  if (!config) return notConfigured();
  const guard = guardWrite(request, env);
  if (guard) return guard;
  const body = await readJson(request, MAX_BODY_BYTES);
  if (typeof body === 'string') return fail('bad_request', body, 400);
  if ('tooLarge' in body) return fail('too_large', MANAGE_TEXT.badRequest, 413);
  return { config, body };
}

async function limited(env: AdminEnv, request: Request, scope: string, limit: number): Promise<boolean> {
  const ip = await sha256Hex(`manage:${scope}:${request.headers.get('cf-connecting-ip') ?? 'unknown'}`);
  if (await isLimited(env.DB, scope, [ip], limit, 3600)) return true;
  await recordHits(env.DB, scope, [ip]);
  return false;
}

// ---------------------------------------------------------------- registration (signed in)

/** POST /api/manage/passkey/register/options */
export async function handleRegisterOptions(request: Request, env: AdminEnv, email: string, deps: AuthDeps = {}): Promise<Response> {
  const o = await open(request, env);
  if (o instanceof Response) return o;
  const now = deps.now?.() ?? new Date();
  const live = await env.DB.prepare('SELECT credential_id, transports FROM admin_passkeys WHERE email = ? AND revoked_at IS NULL')
    .bind(email).all<{ credential_id: string; transports: string | null }>();
  if (live.results.length >= MAX_PASSKEYS_PER_ADDRESS) return fail('passkey_limit', MANAGE_TEXT.passkeyLimit, 409);
  const { rpID } = relyingParty(request);
  const options = await generateRegistrationOptions({
    rpName: RP_NAME, rpID, userName: email, userDisplayName: email, userID: await userHandle(o.config, email),
    attestationType: 'none',
    excludeCredentials: live.results.map((r) => ({ id: r.credential_id, transports: transportsOf(r.transports) })),
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  });
  await storeChallenge(env.DB, options.challenge, 'register', email, now);
  return json({ ok: true, options });
}

/** POST /api/manage/passkey/register/verify  {response, name?} */
export async function handleRegisterVerify(request: Request, env: AdminEnv, email: string, deps: AuthDeps = {}): Promise<Response> {
  const o = await open(request, env);
  if (o instanceof Response) return o;
  const now = deps.now?.() ?? new Date();
  const { rpID, origin } = relyingParty(request);
  const response = o.body.response;
  const challenge = challengeOf(response);
  const bad = () => fail('passkey_failed', MANAGE_TEXT.passkeyFailed, 400);
  if (!isObject(response) || !challenge || !(await useChallenge(env.DB, challenge, 'register', email, now))) return bad();
  const live = await env.DB.prepare('SELECT COUNT(*) AS n FROM admin_passkeys WHERE email = ? AND revoked_at IS NULL').bind(email).first<{ n: number }>();
  if ((live?.n ?? 0) >= MAX_PASSKEYS_PER_ADDRESS) return fail('passkey_limit', MANAGE_TEXT.passkeyLimit, 409);

  let info;
  try {
    const v = await verifyRegistrationResponse({
      response: response as unknown as RegistrationResponseJSON, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
      requireUserVerification: true,
    });
    if (!v.verified) return bad();
    info = v.registrationInfo;
  } catch (e) {
    logLine({ outcome: 'passkey_register_failed', error: (e as Error).message });
    return bad();
  }
  const name = cleanName(o.body.name, deviceName(request.headers.get('user-agent')));
  try {
    await env.DB.prepare(
      `INSERT INTO admin_passkeys (credential_id, email, rp_id, public_key, counter, transports, device_type, backed_up, name, created_at, last_used_at, revoked_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)`,
    ).bind(info.credential.id, email, rpID, b64urlEncode(info.credential.publicKey), info.credential.counter,
      JSON.stringify(info.credential.transports ?? []), info.credentialDeviceType, info.credentialBackedUp ? 1 : 0, name, now.toISOString()).run();
  } catch (e) {
    logLine({ outcome: 'passkey_store_failed', error: (e as Error).message }); // most likely the same passkey twice
    return bad();
  }
  await audit(env.DB, email, 'passkey-added', name, now);
  logLine({ outcome: 'passkey_added' });
  return json({ ok: true, message: MANAGE_TEXT.passkeyAdded, passkey: view({ credential_id: info.credential.id, name, created_at: now.toISOString(), last_used_at: null }) });
}

// ---------------------------------------------------------------- sign-in (no session)

/** POST /api/manage/passkey/login/options */
export async function handleLoginOptions(request: Request, env: AdminEnv, deps: AuthDeps = {}): Promise<Response> {
  const o = await open(request, env);
  if (o instanceof Response) return o;
  if (await limited(env, request, 'manage-passkey-options', PASSKEY_LIMITS.optionsPerIpHour)) return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  const now = deps.now?.() ?? new Date();
  const options = await generateAuthenticationOptions({ rpID: relyingParty(request).rpID, userVerification: 'required', allowCredentials: [] });
  await storeChallenge(env.DB, options.challenge, 'login', null, now);
  return json({ ok: true, options });
}

/** POST /api/manage/passkey/login/verify  {response} */
export async function handleLoginVerify(request: Request, env: AdminEnv, deps: AuthDeps = {}): Promise<Response> {
  const o = await open(request, env);
  if (o instanceof Response) return o;
  if (await limited(env, request, 'manage-passkey-verify', PASSKEY_LIMITS.verifyPerIpHour)) return fail('rate_limited', MANAGE_TEXT.tooMany, 429, { 'retry-after': '3600' });
  const now = deps.now?.() ?? new Date();
  const { rpID, origin } = relyingParty(request);
  const response = o.body.response;
  const challenge = challengeOf(response);
  const refuse = async (email: string, detail: string) => {
    if (email) await audit(env.DB, email, 'passkey-sign-in-failed', detail, now);
    return fail('passkey_failed', MANAGE_TEXT.passkeyFailed, 401);
  };
  if (!isObject(response) || typeof response.id !== 'string' || !challenge) return refuse('', '');
  if (!(await useChallenge(env.DB, challenge, 'login', null, now))) return refuse('', '');

  const row = await env.DB.prepare('SELECT * FROM admin_passkeys WHERE credential_id = ?').bind(response.id).first<PasskeyRow>();
  if (!row || row.revoked_at) return refuse('', '');
  if (!o.config.emails.has(row.email)) return refuse(row.email, 'address no longer in ADMIN_EMAILS');
  if (row.rp_id !== rpID) return refuse(row.email, 'passkey belongs to another site name');
  const publicKey = b64urlDecode(row.public_key);
  if (!publicKey) return refuse(row.email, 'stored key unreadable');

  let newCounter: number;
  try {
    const v = await verifyAuthenticationResponse({
      response: response as unknown as AuthenticationResponseJSON, expectedChallenge: challenge, expectedOrigin: origin, expectedRPID: rpID,
      credential: { id: row.credential_id, publicKey, counter: row.counter, transports: transportsOf(row.transports) },
      requireUserVerification: true,
    });
    if (!v.verified) return refuse(row.email, 'signature not verified');
    newCounter = v.authenticationInfo.newCounter;
  } catch (e) {
    logLine({ outcome: 'passkey_login_failed', error: (e as Error).message });
    return refuse(row.email, 'check failed');
  }
  // The counter only moves forward (a cloned authenticator would send an old one). Atomic against a parallel use.
  const moved = await env.DB.prepare('UPDATE admin_passkeys SET counter = ?, last_used_at = ? WHERE credential_id = ? AND counter = ? AND revoked_at IS NULL')
    .bind(newCounter, now.toISOString(), row.credential_id, row.counter).run();
  if ((moved.meta.changes ?? 0) !== 1) return refuse(row.email, 'counter changed during sign-in');

  await audit(env.DB, row.email, 'sign-in', `passkey "${row.name}" (30 days)`, now);
  logLine({ outcome: 'signed_in', via: 'passkey' });
  return startSession(env, o.config, row.email, now, TRUSTED_SESSION_TTL_SECONDS);
}

// ---------------------------------------------------------------- list and remove (signed in)

/** GET /api/manage/passkeys */
export async function handleListPasskeys(env: AdminEnv, email: string): Promise<Response> {
  const r = await env.DB.prepare('SELECT credential_id, name, created_at, last_used_at FROM admin_passkeys WHERE email = ? AND revoked_at IS NULL ORDER BY created_at')
    .bind(email).all<PasskeyRow>();
  return json({ ok: true, passkeys: r.results.map(view) });
}

/** POST /api/manage/passkeys/remove  {id} */
export async function handleRemovePasskey(request: Request, env: AdminEnv, email: string, deps: AuthDeps = {}): Promise<Response> {
  const o = await open(request, env);
  if (o instanceof Response) return o;
  const now = deps.now?.() ?? new Date();
  const id = typeof o.body.id === 'string' ? o.body.id : '';
  const row = id.length > 0 && id.length <= 1024
    ? await env.DB.prepare('SELECT name FROM admin_passkeys WHERE credential_id = ? AND email = ? AND revoked_at IS NULL').bind(id, normaliseEmail(email)).first<{ name: string }>()
    : null;
  if (!row) return fail('not_found', MANAGE_TEXT.notFound, 404);
  await env.DB.prepare('UPDATE admin_passkeys SET revoked_at = ? WHERE credential_id = ? AND email = ? AND revoked_at IS NULL').bind(now.toISOString(), id, email).run();
  await audit(env.DB, email, 'passkey-removed', row.name, now);
  return json({ ok: true, message: MANAGE_TEXT.passkeyRemoved });
}
