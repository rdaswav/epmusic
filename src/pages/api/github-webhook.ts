import type { APIRoute } from 'astro';
// Bindings and secrets come from cloudflare:workers (as in api/report.ts).
import { env } from 'cloudflare:workers';
import { handleGithubWebhook, type WebhookEnv } from '../../lib/github-webhook';

export const prerender = false;

// C-21: GitHub's webhook for the feedback loop (signature checked with GITHUB_WEBHOOK_SECRET). Content type must be
// application/json in the webhook settings: Astro refuses cross-site form posts before the handler runs.
export const POST: APIRoute = ({ request }) => handleGithubWebhook(request, env as unknown as WebhookEnv);

export const ALL: APIRoute = () =>
  new Response('Method not allowed', { status: 405, headers: { allow: 'POST', 'x-robots-tag': 'noindex' } });
