# Decisions log

Judgement calls made during the build (one line each), plus copy flags for the client.

## Build decisions

- [A-01] Package manager is pnpm, not npm: npm's resolver crashes on a TinaCMS peer dependency (react-final-form wants React <=18); pnpm installs it with a warning, as in Tina's own Astro starter.
- [A-01] Pinned Astro 6.4.8 with @astrojs/cloudflare 13.7.0 (the combination Tina's Astro starter is tested on), not Astro 7 / adapter 14, which need Vite 8 while @tinacms/cli uses Vite 7.
- [A-01] `pnpm build` picks Tina's mode itself: local mode (content read from the repo, no cloud) until PUBLIC_TINA_CLIENT_ID and TINA_TOKEN exist, then cloud mode.
- [A-01] The Cloudflare adapter enables Astro sessions on a KV binding named SESSION. Its namespace ID must be pinned in wrangler.jsonc when the Cloudflare account exists (H1-01), or editor-triggered redeploys fail.
- [A-01] Placeholder home page renders the site name from Tina settings; replaced in A-12.

## Copy flags

See `phase1/content-inventory.md` §8 for the 23 flags found in the audit.
