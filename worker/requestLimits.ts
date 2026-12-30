import type {D1Database} from './datasetRuntime.ts';
import {RequestRefused, clientAddress, hashText} from './syncRequests.ts';

/** Limits on what one address may do without an account. Only a hash of the address is kept. */

export const LIMIT_WINDOW_MS = 15 * 60 * 1000;

/** A new sync code, a wrong guess at one, or a new link to a tree. */
type AttemptKind = 'new' | 'wrong' | 'share';

export async function overLimit(
  db: D1Database,
  clientHash: string,
  kind: AttemptKind,
  maximum: number,
  now: number,
): Promise<boolean> {
  const recent = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM sync_code_attempts
       WHERE client_hash = ? AND kind = ? AND created_at >= ?`,
    )
    .bind(clientHash, kind, now - LIMIT_WINDOW_MS)
    .first<{count: number}>();
  return (recent?.count ?? 0) >= maximum;
}

export async function recordAttempt(
  db: D1Database,
  clientHash: string,
  kind: AttemptKind,
  now: number,
): Promise<void> {
  const results = await db.batch([
    db.prepare('DELETE FROM sync_code_attempts WHERE created_at < ?').bind(now - LIMIT_WINDOW_MS),
    db
      .prepare('INSERT INTO sync_code_attempts (id, client_hash, kind, created_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), clientHash, kind, now),
  ]);
  // An attempt that cannot be counted cannot be limited.
  if (results.some(result => !result.success)) throw new Error('An attempt could not be counted.');
}

export async function requireClientHash(request: Request, url: URL): Promise<string> {
  const address = clientAddress(request, url);
  if (!address) {
    console.error('Requests cannot be rate limited because the client address is unavailable.');
    throw new RequestRefused('Recipe Tree cannot do this right now.', 503);
  }
  return hashText(`sync-world\n${address}`);
}
