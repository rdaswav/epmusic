// Builds Tina's client + admin, then the Astro site.
// Without TinaCloud credentials (before H1-03) Tina runs in local mode,
// reading content straight from the repo, so the build needs no accounts.
import { execSync } from 'node:child_process';

// Price catalogue first: bad product content fails the build.
execSync('node scripts/build-catalogue.mjs', { stdio: 'inherit' });

const cloud = Boolean(process.env.TINA_TOKEN && process.env.PUBLIC_TINA_CLIENT_ID);
const tina = cloud ? 'tinacms build --content=local' : 'tinacms build --local --skip-cloud-checks';
console.log(`[build] Tina ${cloud ? 'cloud' : 'local'} mode`);
execSync(`npx ${tina} -c "astro build"`, { stdio: 'inherit' });
