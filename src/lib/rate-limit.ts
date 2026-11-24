// D1 sliding-window counter (C-09). Counts hashes only. C-08's invoice_requests table keeps its own helpers in db.ts.
import type { D1Database } from './db';

export async function sha256Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Highest hit count among `keyHashes` within the scope since `sinceIso`. */
export async function countRecent(db: D1Database, scope: string, keyHashes: string[], sinceIso: string): Promise<number> {
  let max = 0;
  for (const k of keyHashes) {
    const r = await db
      .prepare('SELECT COUNT(*) AS n FROM rate_limits WHERE scope = ? AND key_hash = ? AND created_at > ?')
      .bind(scope, k, sinceIso).first<{ n: number }>();
    max = Math.max(max, r?.n ?? 0);
  }
  return max;
}

/** Records one hit per key and prunes rows older than a day. */
export async function recordHits(db: D1Database, scope: string, keyHashes: string[]): Promise<void> {
  const t = new Date();
  await db.batch([
    ...keyHashes.map((k) => db.prepare('INSERT INTO rate_limits (scope, key_hash, created_at) VALUES (?, ?, ?)').bind(scope, k, t.toISOString())),
    db.prepare('DELETE FROM rate_limits WHERE created_at < ?').bind(new Date(t.getTime() - 24 * 3600 * 1000).toISOString()),
  ]);
}

/** True when any key already has `limit` hits in the last `windowSeconds`. */
export async function isLimited(db: D1Database, scope: string, keyHashes: string[], limit: number, windowSeconds: number): Promise<boolean> {
  const since = new Date(Date.now() - windowSeconds * 1000).toISOString();
  return (await countRecent(db, scope, keyHashes, since)) >= limit;
}
