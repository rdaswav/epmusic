import type { APIRoute } from 'astro';
import { env } from 'cloudflare:workers';
import { handleReport, type ReportEnv } from '../../lib/report-handler';

export const prerender = false;

export const POST: APIRoute = ({ request }) => handleReport(request, env as unknown as ReportEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST', 'x-robots-tag': 'noindex' } });
