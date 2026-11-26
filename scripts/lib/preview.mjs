// Preview-only noindex switch (S-04p). A preview deployment (a *.workers.dev host, or
// PREVIEW_NOINDEX=1) must never be indexed: robots.txt disallows everything, every response carries
// `X-Robots-Tag: noindex`, and there is no sitemap. Production builds take none of these paths, so
// their output is byte-for-byte what it was before.
//
//  - isPreviewBuild(env)              the one switch (build time only)
//  - previewNoindexIntegration()      Astro integration, added to astro.config.mjs only for preview:
//                                     puts the middleware on Worker-served routes (/api, /dl, ...)
//  - applyPreviewOutput(clientDir)    post-build: robots.txt, `_headers` (static assets), no sitemap
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const NOINDEX_VALUE = 'noindex, nofollow';
export const PREVIEW_ROBOTS = 'User-agent: *\nDisallow: /\n';
const HEADERS_RULE = `/*\n  X-Robots-Tag: ${NOINDEX_VALUE}\n`;

const hostOf = (url) => { try { return new URL(url).hostname.toLowerCase(); } catch { return ''; } };

/** True for a preview build: SITE_URL on workers.dev, or PREVIEW_NOINDEX=1. */
export function isPreviewBuild(env = process.env) {
  if (env.PREVIEW_NOINDEX === '1') return true;
  return hostOf(env.SITE_URL ?? '').endsWith('.workers.dev');
}

/** Astro integration: Worker-served routes get the noindex header. Only added for preview builds. */
export function previewNoindexIntegration() {
  return {
    name: 'epmusic-preview-noindex',
    hooks: {
      'astro:config:setup': ({ addMiddleware }) => {
        addMiddleware({
          entrypoint: fileURLToPath(new URL('../../src/lib/preview-noindex-middleware.ts', import.meta.url)),
          order: 'post',
        });
      },
    },
  };
}

/**
 * Rewrites the built static output for a preview. Returns what it changed. Does nothing (and writes
 * nothing) unless `env` is a preview build.
 */
export function applyPreviewOutput(clientDir, { env = process.env, fs = { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } } = {}) {
  if (!isPreviewBuild(env)) return [];
  const changed = [];
  fs.writeFileSync(path.join(clientDir, 'robots.txt'), PREVIEW_ROBOTS);
  changed.push('robots.txt: Disallow: /');

  const headersFile = path.join(clientDir, '_headers');
  const before = fs.existsSync(headersFile) ? fs.readFileSync(headersFile, 'utf8') : '';
  if (!before.includes(`X-Robots-Tag: ${NOINDEX_VALUE}`)) {
    const sep = before === '' ? '' : before.endsWith('\n') ? '\n' : '\n\n';
    fs.writeFileSync(headersFile, `${before}${sep}${HEADERS_RULE}`);
    changed.push('_headers: X-Robots-Tag on every static route');
  }

  for (const f of fs.readdirSync(clientDir)) {
    if (/^sitemap.*\.xml$/.test(f)) {
      fs.rmSync(path.join(clientDir, f));
      changed.push(`${f}: removed`);
    }
  }
  return changed;
}
