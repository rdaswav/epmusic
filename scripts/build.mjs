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
