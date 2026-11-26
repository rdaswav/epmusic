import { createHash } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';

// Runs against the built site served by `astro preview` (Cloudflare workerd).
// Each checkout (worktree) gets its own port, derived from its path, so parallel runs never
// reuse another checkout's server. Override with PW_PORT.
const port =
  Number(process.env.PW_PORT) ||
  4400 + (parseInt(createHash('sha1').update(process.cwd()).digest('hex').slice(0, 6), 16) % 500);
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL, trace: 'off' },
  webServer: {
    command: `pnpm preview --port ${port}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 900 } } },
  ],
});
