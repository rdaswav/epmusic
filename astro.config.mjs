// @ts-check
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import sitemap from '@astrojs/sitemap';
import tina from '@tinacms/astro/integration';
import { tinaAdminDevRedirect } from '@tinacms/astro/vite';

// Every content page prerenders to static HTML. Only the on-demand routes
// (/tina-island/* for visual editing, /api/* and /dl/* for commerce) run in
// the Cloudflare Worker. See deliverables/F-build-plan.md §1–2.
// noindex pages (src/pages): kept out of the sitemap too. The drafts stay out until approved.
// /request-invoice is a transactional form (A-15): noindex, so it is out of the sitemap as well.
const NOINDEX = new Set(['/thank-you', '/404', '/privacy', '/terms', '/request-invoice']);

export default defineConfig({
  site: process.env.SITE_URL || 'https://www.epmusic.com.au',
  output: 'static',
  adapter: cloudflare(),
  integrations: [sitemap({ filter: (page) => !page.includes('/dev/') && !NOINDEX.has(new URL(page).pathname.replace(/\/$/, '')) }), tina()],
  build: { inlineStylesheets: 'always' },
  vite: {
    plugins: [tinaAdminDevRedirect()],
    ssr: { noExternal: ['@tinacms/astro', '@tinacms/bridge'] },
  },
});
