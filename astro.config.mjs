// @ts-check
import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';
import tina from '@tinacms/astro/integration';
import { tinaAdminDevRedirect } from '@tinacms/astro/vite';
import { isPreviewBuild, previewNoindexIntegration } from './scripts/lib/preview.mjs';
import { hiddenProductPaths } from './scripts/lib/hidden-products.mjs';

// Every content page prerenders to static HTML. Only the on-demand routes
// (/tina-island/* for visual editing, /api/* and /dl/* for commerce) run in
// the Cloudflare Worker. See deliverables/F-build-plan.md §1–2.
// noindex pages (src/pages): kept out of the sitemap too. The drafts stay out until approved.
// /request-invoice is a transactional form (A-15): noindex, so it is out of the sitemap as well.
// /cart and /checkout are the cart and the single purchase form (A-26): transactional pages, noindex, out of the sitemap.
// /report is the unlisted client report form (A-19): noindex, no links, out of the sitemap.
// /manage is the unlisted client administration page (A-20): the same rules.
// C-18: the product pages of products hidden from the buy page (hideFromBuyPage in content/products) stay reachable
// for old links but are noindex and out of the sitemap too.
const NOINDEX = new Set(['/thank-you', '/404', '/privacy', '/terms', '/request-invoice', '/cart', '/checkout', '/report', '/manage', ...hiddenProductPaths(fileURLToPath(new URL('.', import.meta.url)))]);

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
