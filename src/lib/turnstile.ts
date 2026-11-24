// Cloudflare Turnstile server-side verification, shared by /api/invoice-request (C-08) and /api/contact (C-09).
export const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Server-side Turnstile check. Fails closed. */
export async function verifyTurnstile(
  secret: string, token: unknown, ip: string | null, f: typeof fetch, url: string = TURNSTILE_VERIFY_URL,
): Promise<'ok' | 'failed' | 'unavailable'> {
  if (typeof token !== 'string' || !token || token.length > 2048) return 'failed';
  const body = new URLSearchParams({ secret, response: token });
  if (ip) body.set('remoteip', ip);
  try {
    const res = await f(url, { method: 'POST', body });
    if (!res.ok) return 'unavailable';
    const j = (await res.json()) as { success?: boolean };
    return j.success === true ? 'ok' : 'failed';
  } catch {
    return 'unavailable';
  }
}
