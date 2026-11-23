import type { APIRoute } from 'astro';
// Bindings and secrets come from cloudflare:workers (as in api/checkout.ts).
import { env } from 'cloudflare:workers';
import { handleResend, type ResendEnv } from '../../../lib/resend-handler';

export const prerender = false;

// Protected by Cloudflare Access (F-build-plan §6) and by the handler's own
// Access JWT check. Never pass `verifyAccess` here: it is a test-only bypass.
// TODO(C-06): pass `sendLinks` so a resend also emails the buyer.
export const POST: APIRoute = ({ request }) => handleResend(request, env as unknown as ResendEnv);

export const ALL: APIRoute = () =>
  new Response(JSON.stringify({ error: 'Method not allowed' }), {
    status: 405, headers: { allow: 'POST', 'content-type': 'application/json' },
  });
