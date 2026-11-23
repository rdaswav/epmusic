import type { APIRoute } from 'astro';
// Astro 6 + @astrojs/cloudflare 13: bindings and secrets are read from
// cloudflare:workers (Astro.locals.runtime was removed).
import { env } from 'cloudflare:workers';
import { handleCheckout, type CheckoutEnv } from '../../lib/checkout-handler';

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleCheckout(request, env as unknown as CheckoutEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
