// Detects finished HUMAN tasks (BUILD_STATUS.md `detect:` checks) so the
// build loop never has to ask. Prints JSON: { "<task id>": true|false }.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';

const env = (...names) => names.every((n) => Boolean(process.env[n]));
const run = (cmd) => { try { execSync(cmd, { stdio: 'ignore', timeout: 60_000 }); return true; } catch { return false; } };

async function stripeTestKeyWorks() {
  const key = process.env.STRIPE_TEST_SECRET_KEY;
  if (!key || !key.startsWith('sk_test_')) return false; // never accept a live key here
  try {
    const res = await fetch('https://api.stripe.com/v1/balance', { headers: { Authorization: `Bearer ${key}` } });
    return res.ok;
  } catch { return false; }
}

function wixExportPresent() {
  const dir = 'private/wix-export';
  return existsSync(dir) && readdirSync(dir).length > 0;
}

function repoMovedToClient() {
  try {
    const url = execSync('git remote get-url origin', { encoding: 'utf8' }).trim();
    return !/github\.com[/:]rdaswav\//.test(url);
  } catch { return false; }
}

const results = {
  'H1-01': env('CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID') && run('npx wrangler whoami'),
  'H1-02': env('STRIPE_TEST_SECRET_KEY', 'STRIPE_TEST_WEBHOOK_SECRET') && (await stripeTestKeyWorks()),
  'H1-03': env('PUBLIC_TINA_CLIENT_ID', 'TINA_TOKEN'),
  'H1-04': env('RESEND_API_KEY', 'KIT_FORM_ID'),
  'H1-05': wixExportPresent(),
  'H1-06': repoMovedToClient(),
};
console.log(JSON.stringify(results, null, 2));
