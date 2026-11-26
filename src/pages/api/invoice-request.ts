import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { handleInvoiceRequest, type InvoiceRequestEnv } from '../../lib/invoice-request-handler';

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleInvoiceRequest(request, env as unknown as InvoiceRequestEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
