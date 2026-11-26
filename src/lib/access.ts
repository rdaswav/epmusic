// Cloudflare Access JWT verification (C-04), Web Crypto only. Access puts a
// signed JWT in the Cf-Access-Jwt-Assertion header of every request it lets
// through to a protected path. We verify it ourselves as well, so a request
// that reaches the Worker some other way (a misconfigured Access app, the
// workers.dev URL) is still refused.
//
// Checks: RS256 only; `kid` in the team's JWKS
// (https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs, cached per isolate);
// signature; `iss` = https://<ACCESS_TEAM_DOMAIN>; `aud` contains ACCESS_AUD;
// `exp` in the future; `nbf` (and `iat`) not in the future.
import { b64urlDecode } from './links';

export interface AccessEnv {
  ACCESS_TEAM_DOMAIN?: string;
  ACCESS_AUD?: string;
  [binding: string]: unknown;
}

export interface AccessIdentity {
  /** Who signed in: the email claim, else the service token's common_name, else sub. */
  subject: string;
  email: string | null;
  claims: Record<string, unknown>;
}

/** Missing or unusable ACCESS_* configuration. */
export class AccessConfigError extends Error {}
/** The request carries no Access JWT. */
export class AccessMissingError extends Error {}
/** The JWT is present but not valid for this application. */
export class AccessInvalidError extends Error {}

export interface AccessVerifyOptions {
  /** Fetch used for the JWKS. Tests inject a mock. */
  fetch?: typeof fetch;
  now?: () => Date;
}

export const ACCESS_HEADER = 'cf-access-jwt-assertion';
const MAX_JWT_LENGTH = 8192;
/** Allowed clock difference for nbf/iat only; exp has none. */
const CLOCK_SKEW_SECONDS = 30;
/** JWKS kept this long per isolate. Access rotates keys every 6 weeks, with overlap. */
export const JWKS_TTL_MS = 60 * 60 * 1000;
/** An unknown kid triggers a refetch at most this often (no fetch amplification). */
export const JWKS_MIN_REFETCH_MS = 60 * 1000;

const TEAM_DOMAIN_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;
const AUD_RE = /^[A-Za-z0-9]{16,128}$/;

/** "https://team.cloudflareaccess.com/" or "team.cloudflareaccess.com" -> "team.cloudflareaccess.com". */
export function normaliseTeamDomain(v: string | undefined): string {
  const d = (v ?? '').trim().toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
  if (!TEAM_DOMAIN_RE.test(d)) throw new AccessConfigError('ACCESS_TEAM_DOMAIN must be <team>.cloudflareaccess.com');
  return d;
}

interface CachedJwks { keys: Map<string, CryptoKey>; fetchedAt: number }
const jwksCache = new Map<string, CachedJwks>();

/** Test helper: forget cached keys. */
export function clearJwksCache(): void {
  jwksCache.clear();
}

async function fetchJwks(url: string, f: typeof fetch, nowMs: number): Promise<CachedJwks> {
  const res = await f(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new AccessInvalidError(`JWKS fetch failed (${res.status})`);
  const body = (await res.json()) as { keys?: unknown };
  const keys = new Map<string, CryptoKey>();
  for (const k of Array.isArray(body.keys) ? body.keys : []) {
    const j = k as Record<string, unknown>;
    if (j.kty !== 'RSA' || typeof j.kid !== 'string' || typeof j.n !== 'string' || typeof j.e !== 'string') continue;
    if (j.alg !== undefined && j.alg !== 'RS256') continue;
    if (j.use !== undefined && j.use !== 'sig') continue;
    try {
      const key = await crypto.subtle.importKey(
        'jwk', { kty: 'RSA', n: j.n, e: j.e, alg: 'RS256', ext: true },
        { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'],
      );
      keys.set(j.kid, key);
    } catch { /* skip unusable key */ }
  }
  return { keys, fetchedAt: nowMs };
}

async function keyFor(teamDomain: string, kid: string, f: typeof fetch, nowMs: number): Promise<CryptoKey | null> {
  const url = `https://${teamDomain}/cdn-cgi/access/certs`;
  let c = jwksCache.get(url);
  const stale = !c || nowMs - c.fetchedAt > JWKS_TTL_MS;
  const unknownKid = c && !c.keys.has(kid) && nowMs - c.fetchedAt > JWKS_MIN_REFETCH_MS;
  if (stale || unknownKid) {
    try {
      c = await fetchJwks(url, f, nowMs);
      jwksCache.set(url, c);
    } catch (e) {
      // Keep using a previous set if the refetch fails; without one, refuse.
      if (!c) throw e instanceof AccessInvalidError ? e : new AccessInvalidError('JWKS fetch failed');
    }
  }
  return c?.keys.get(kid) ?? null;
}

function parseJson(bytes: Uint8Array | null): Record<string, unknown> | null {
  if (!bytes) return null;
  try {
    const v = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) as unknown;
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/**
 * Verifies the request's Access JWT. Throws AccessConfigError (ACCESS_* unset
 * or malformed), AccessMissingError (no header) or AccessInvalidError.
 */
export async function verifyAccessJwt(
  request: Request, env: AccessEnv, opts: AccessVerifyOptions = {},
): Promise<AccessIdentity> {
  const teamDomain = normaliseTeamDomain(env.ACCESS_TEAM_DOMAIN);
  const aud = (env.ACCESS_AUD ?? '').trim();
  if (!AUD_RE.test(aud)) throw new AccessConfigError('ACCESS_AUD is not set or malformed');

  const jwt = request.headers.get(ACCESS_HEADER)?.trim();
  if (!jwt) throw new AccessMissingError('no Access JWT');
  if (jwt.length > MAX_JWT_LENGTH) throw new AccessInvalidError('JWT too long');
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new AccessInvalidError('JWT malformed');
  const [h64, p64, s64] = parts;
  const header = parseJson(b64urlDecode(h64));
  const payload = parseJson(b64urlDecode(p64));
  const sig = b64urlDecode(s64);
  if (!header || !payload || !sig || sig.length === 0) throw new AccessInvalidError('JWT malformed');
  if (header.alg !== 'RS256') throw new AccessInvalidError('JWT alg must be RS256');
  if (header.crit !== undefined) throw new AccessInvalidError('JWT crit header not supported');
  if (typeof header.kid !== 'string' || !header.kid) throw new AccessInvalidError('JWT has no kid');

  const nowMs = (opts.now?.() ?? new Date()).getTime();
  const key = await keyFor(teamDomain, header.kid, opts.fetch ?? fetch, nowMs);
  if (!key) throw new AccessInvalidError('JWT kid not in JWKS');
  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5', key, sig, new TextEncoder().encode(`${h64}.${p64}`),
  );
  if (!ok) throw new AccessInvalidError('JWT signature invalid');

  const now = nowMs / 1000;
  if (payload.iss !== `https://${teamDomain}`) throw new AccessInvalidError('JWT iss mismatch');
  const auds = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!auds.some((a) => a === aud)) throw new AccessInvalidError('JWT aud mismatch');
  if (!isNum(payload.exp) || now >= payload.exp) throw new AccessInvalidError('JWT expired');
  if (payload.nbf !== undefined && (!isNum(payload.nbf) || payload.nbf > now + CLOCK_SKEW_SECONDS)) {
    throw new AccessInvalidError('JWT not yet valid');
  }
  if (payload.iat !== undefined && (!isNum(payload.iat) || payload.iat > now + CLOCK_SKEW_SECONDS)) {
    throw new AccessInvalidError('JWT issued in the future');
  }

  const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const email = str(payload.email);
  const subject = email ?? str(payload.common_name) ?? str(payload.sub);
  if (!subject) throw new AccessInvalidError('JWT has no subject');
  return { subject, email, claims: payload };
}
