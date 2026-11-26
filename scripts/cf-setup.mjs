// Idempotent Cloudflare account setup (S-04p). Usage and steps: scripts/lib/cf-setup.mjs and
// deliverables/G-deploy-runbook.md. Needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID.
//   node scripts/cf-setup.mjs --dry-run        print the plan, change nothing
//   node scripts/cf-setup.mjs                  run every step
//   node scripts/cf-setup.mjs --only secrets   run one step
import { runSetup } from './lib/cf-setup.mjs';
import { createWranglerRunner } from './lib/setup-common.mjs';

const { exitCode } = await runSetup({ argv: process.argv.slice(2), env: process.env, deps: { runner: createWranglerRunner({ env: process.env }) } });
process.exit(exitCode);
