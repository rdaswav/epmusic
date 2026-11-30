// Builds Tina's client + admin, then the Astro site.
// Without TinaCloud credentials (before H1-03) Tina runs in local mode,
// reading content straight from the repo, so the build needs no accounts.
import { execSync } from 'node:child_process';
import { createServer } from 'node:net';

// Tina's local build starts a GraphQL server and a datalayer server (default ports 4001 and
// 9000). Parallel builds in other worktrees would collide, so pick free ports unless set.
const freePort = () =>
  new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
const gqlPort = process.env.TINA_PORT || (await freePort());
const dataPort = process.env.TINA_DATALAYER_PORT || (await freePort());

// Price catalogue first: bad product content fails the build.
execSync('node scripts/build-catalogue.mjs', { stdio: 'inherit' });

// Responsive WebP derivatives of public/uploads (cached by sha256); Picture.astro links to them.
execSync('node scripts/build-images.mjs', { stdio: 'inherit' });

const cloud = Boolean(process.env.TINA_TOKEN && process.env.PUBLIC_TINA_CLIENT_ID);
const tina = cloud ? 'tinacms build --content=local' : 'tinacms build --local --skip-cloud-checks';
console.log(`[build] Tina ${cloud ? 'cloud' : 'local'} mode`);
execSync(`npx ${tina} --port ${gqlPort} --datalayer-port ${dataPort} -c "astro build"`, { stdio: 'inherit' });

// Broken-image guard: a built page must never point at TinaCloud's CDN or its staging folders (they do not exist on
// this site; the live site once lost every image this way). Failing here keeps the previous deployment live.
{
  const { readdirSync, readFileSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const bad = /(?:src|srcset|href|poster|content)="(?:https:\/\/assets\.tina\.io|\/uploads\/__staging)/;
  const offenders = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (name.endsWith('.html') && bad.test(readFileSync(path, 'utf8'))) offenders.push(path);
    }
  };
  walk('dist/client');
  if (offenders.length) {
    console.error(`[build] ${offenders.length} page(s) point at TinaCloud asset addresses that do not exist here: ${offenders.slice(0, 5).join(', ')}`);
    process.exit(1);
  }
}

// Preview deployments (a *.workers.dev SITE_URL, or PREVIEW_NOINDEX=1): robots.txt, headers and no
// sitemap. A no-op for production builds. See scripts/lib/preview.mjs (S-04p).
const { applyPreviewOutput, isPreviewBuild } = await import('./lib/preview.mjs');
if (isPreviewBuild(process.env)) {
  for (const line of applyPreviewOutput('dist/client')) console.log(`[build] preview noindex: ${line}`);
}
