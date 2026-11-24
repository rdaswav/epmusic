import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { handleContact, type ContactEnv } from '../../lib/contact-handler';

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleContact(request, env as unknown as ContactEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST' } });
