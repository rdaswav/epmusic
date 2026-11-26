// Build and deploy the preview Worker to workers.dev (S-04p). See scripts/lib/deploy-preview.mjs and
// deliverables/G-deploy-runbook.md. Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
//   node scripts/deploy-preview.mjs --dry-run
//   node scripts/deploy-preview.mjs
import { runDeployPreview } from './lib/deploy-preview.mjs';
import { createWranglerRunner } from './lib/setup-common.mjs';

const { exitCode } = await runDeployPreview({ argv: process.argv.slice(2), env: process.env, deps: { runner: createWranglerRunner({ env: process.env }) } });
process.exit(exitCode);
