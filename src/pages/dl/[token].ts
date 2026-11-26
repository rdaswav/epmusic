import type { APIRoute } from 'astro';
// Bindings and secrets come from cloudflare:workers (as in api/checkout.ts).
import { env } from 'cloudflare:workers';
import { handleDownload, type DownloadEnv } from '../../lib/download-handler';

export const prerender = false;

// Signed, expiring links to private R2 objects. GET and HEAD only; the handler
// answers 405 for anything else.
const handle: APIRoute = ({ request, params }) =>
  handleDownload(request, params.token ?? '', env as unknown as DownloadEnv);

export const GET = handle;
export const HEAD = handle;
export const ALL = handle;
