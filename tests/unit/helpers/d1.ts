// Shared Miniflare D1 setup for unit tests: every migration, in order.
import { readdirSync, readFileSync } from 'node:fs';
import type { D1Database } from '../../../src/lib/db';

const dir = new URL('../../../migrations/', import.meta.url);

export const migrationStatements = (): string[] =>
  readdirSync(dir)
    .filter((f) => f.endsWith('.sql'))
    .sort()
    .flatMap((f) =>
      readFileSync(new URL(f, dir), 'utf8')
        .replace(/--.*$/gm, '')
        .split(';')
        .map((s) => s.trim())
        .filter(Boolean),
    );

const TABLES = ['admin_passkey_challenges', 'admin_passkeys', 'admin_upload_parts', 'admin_uploads', 'admin_sessions', 'admin_login_codes', 'admin_audit', 'reports', 'rate_limits', 'invoice_requests', 'fulfilment_steps', 'promo_credits', 'licences', 'processed_events', 'licence_counters', 'orders'];

/** Drops every table and re-applies all migrations. */
export async function resetDb(db: D1Database): Promise<void> {
  await db.batch(TABLES.map((t) => db.prepare(`DROP TABLE IF EXISTS ${t}`)));
  for (const s of migrationStatements()) await db.prepare(s).run();
}
