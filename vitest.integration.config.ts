import { defineConfig } from 'vitest/config';

// Commerce integration suite (C-10): drives the BUILT Worker over HTTP. See tests/integration/README.md.
// INTEGRATION_TARGET=real (C-11) runs only real.test.ts against real Stripe test mode and Resend.
const real = process.env.INTEGRATION_TARGET === 'real';

export default defineConfig({
  test: {
    include: real ? ['tests/integration/real.test.ts'] : ['tests/integration/**/*.test.ts'],
    exclude: real ? [] : ['tests/integration/real.test.ts', '**/node_modules/**'],
    globalSetup: ['tests/integration/support/global-setup.ts'],
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 240_000,
  },
});
