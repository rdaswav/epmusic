// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';
import tina from '@tinacms/astro/integration';
import { tinaAdminDevRedirect } from '@tinacms/astro/vite';
import { isPreviewBuild, previewNoindexIntegration } from './scripts/lib/preview.mjs';

// Every content page prerenders to static HTML. Only the on-demand routes
// (/tina-island/* for visual editing, /api/* and /dl/* for commerce) run in
// the Cloudflare Worker. See deliverables/F-build-plan.md §1–2.
// noindex pages (src/pages): kept out of the sitemap too. The drafts stay out until approved.
// /request-invoice is a transactional form (A-15): noindex, so it is out of the sitemap as well.
// /report is the unlisted client report form (A-19): noindex, no links, out of the sitemap.
// /manage is the unlisted client administration page (A-20): the same rules.
const NOINDEX = new Set(['/thank-you', '/404', '/privacy', '/terms', '/request-invoice', '/report', '/manage']);

// Preview builds (a *.workers.dev SITE_URL, or PREVIEW_NOINDEX=1) are never indexed: no sitemap and
// a noindex middleware (robots.txt and _headers are rewritten after the build, scripts/build.mjs).
// A production build takes neither branch and its output is unchanged. See scripts/lib/preview.mjs.
const preview = isPreviewBuild(process.env);

export default defineConfig({
  site: process.env.SITE_URL || 'https://www.epmusic.com.au',
  output: 'static',
  adapter: cloudflare(),
  integrations: [
    ...(preview
      ? [previewNoindexIntegration()]
      : [sitemap({ filter: (page) => !NOINDEX.has(new URL(page).pathname.replace(/\/$/, '')) })]),
    tina(),
  ],
  build: { inlineStylesheets: 'always' },
  vite: {
    plugins: [tinaAdminDevRedirect()],
    ssr: { noExternal: ['@tinacms/astro', '@tinacms/bridge'] },
  },
});
