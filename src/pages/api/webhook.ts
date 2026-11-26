import type { APIRoute } from 'astro';
// Bindings and secrets come from cloudflare:workers (as in checkout.ts).
import { env } from 'cloudflare:workers';
import { handleWebhook, type WebhookEnv } from '../../lib/webhook-handler';

export const prerender = false;

// Stripe signs the raw body: handleWebhook reads request.text() before any parsing.
export const POST: APIRoute = ({ request }) => handleWebhook(request, env as unknown as WebhookEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
