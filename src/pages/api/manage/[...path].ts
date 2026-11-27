import type { APIRoute } from 'astro';
// Bindings and secrets come from cloudflare:workers (as in api/checkout.ts).
import { env } from 'cloudflare:workers';
import { createSendLinks } from '../../../lib/email-resend';
import { handleManage, type ManageEnv } from '../../../lib/manage-handler';

export const prerender = false;

// The client's administration API (C-16): email-code sign-in, files and orders.
// Every path and method goes through handleManage, which checks configuration,
// CSRF and the session itself. Shapes: deliverables/H-manage-api.md.
export const ALL: APIRoute = ({ request, locals }) => {
  const ctx = (locals as { cfContext?: { waitUntil(p: Promise<unknown>): void } }).cfContext;
  return handleManage(request, env as unknown as ManageEnv, {
    sendLinks: createSendLinks(),
    waitUntil: ctx ? (p) => ctx.waitUntil(p) : undefined,
  });
};
