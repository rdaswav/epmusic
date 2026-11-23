// Verbatim-copy check. Implemented in A-03 once golden/ exists.
import { existsSync } from 'node:fs';
if (!existsSync('golden')) {
  console.log('[check:copy] golden/ not created yet (task A-03); nothing to check');
  process.exit(0);
}
console.error('[check:copy] golden/ exists but the checker has not been implemented');
process.exit(1);
