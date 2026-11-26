// Stripe TEST-MODE webhook endpoint setup (S-04p). See scripts/lib/stripe-setup.mjs and
// deliverables/G-deploy-runbook.md. Needs STRIPE_TEST_SECRET_KEY (sk_test_ only) and SITE_URL.
//   node scripts/stripe-setup.mjs --dry-run
//   node scripts/stripe-setup.mjs            get-or-create the endpoint, store its secret in the Worker
//   node scripts/stripe-setup.mjs --rotate   replace the endpoint (when its signing secret is unknown)
import { createWranglerRunner } from './lib/setup-common.mjs';
import { runStripeSetup } from './lib/stripe-setup.mjs';

const { exitCode } = await runStripeSetup({ argv: process.argv.slice(2), env: process.env, deps: { runner: createWranglerRunner({ env: process.env }) } });
process.exit(exitCode);
