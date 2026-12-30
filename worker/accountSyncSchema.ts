import type {D1Database, D1PreparedStatement} from './datasetRuntime.ts';

/**
 * Account sync storage. Kept apart from the request handlers so account deletion can remove
 * these rows without importing the sync routes.
 */
export const accountSyncSchemaStatements = [
  `CREATE TABLE IF NOT EXISTS account_sync_state (
    user_id TEXT PRIMARY KEY NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS account_trees (
    user_id TEXT NOT NULL,
    tree_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    minecraft_version TEXT NOT NULL,
    pack_name TEXT,
    root_key TEXT NOT NULL,
    source TEXT NOT NULL,
    document TEXT,
    byte_length INTEGER NOT NULL DEFAULT 0,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, tree_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS account_trees_user_revision_idx
   ON account_trees (user_id, revision)`,
  // The Minecraft world a tree was made in. The first world to upload a tree names it.
  `CREATE TABLE IF NOT EXISTS account_tree_worlds (
    user_id TEXT NOT NULL,
    tree_id TEXT NOT NULL,
    world_name TEXT NOT NULL,
    PRIMARY KEY (user_id, tree_id),
    FOREIGN KEY (user_id, tree_id) REFERENCES account_trees(user_id, tree_id) ON DELETE CASCADE
  )`,
  `CREATE TABLE IF NOT EXISTS account_records (
    user_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    record_key TEXT NOT NULL,
    revision INTEGER NOT NULL,
    deleted INTEGER NOT NULL DEFAULT 0,
    value TEXT,
    source TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, kind, record_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS account_records_user_revision_idx
   ON account_records (user_id, revision)`,
  `CREATE TABLE IF NOT EXISTS account_devices (
    id TEXT PRIMARY KEY NOT NULL,
    user_id TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_used_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS account_devices_token_hash_idx
   ON account_devices (token_hash)`,
  `CREATE INDEX IF NOT EXISTS account_devices_user_idx
   ON account_devices (user_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS account_device_links (
    device_code_hash TEXT PRIMARY KEY NOT NULL,
    user_code TEXT NOT NULL,
    device_name TEXT NOT NULL,
    client_hash TEXT NOT NULL,
    user_id TEXT,
    created_at INTEGER NOT NULL,
    expires_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS account_device_links_user_code_idx
   ON account_device_links (user_code)`,
  `CREATE INDEX IF NOT EXISTS account_device_links_rate_limit_idx
   ON account_device_links (client_hash, created_at)`,
  // A world is a set of trees reached by its code. Its trees, choices and devices live in the
  // account tables under a `users` row of their own (provider 'world') that nobody signs in to.
  `CREATE TABLE IF NOT EXISTS sync_worlds (
    id TEXT PRIMARY KEY NOT NULL,
    code TEXT NOT NULL,
    minecraft_version TEXT NOT NULL,
    pack_name TEXT NOT NULL,
    world_name TEXT,
    created_at INTEGER NOT NULL,
    FOREIGN KEY (id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS sync_worlds_code_idx ON sync_worlds (code)`,
  `CREATE TABLE IF NOT EXISTS account_worlds (
    user_id TEXT NOT NULL,
    world_id TEXT NOT NULL,
    added_at INTEGER NOT NULL,
    PRIMARY KEY (user_id, world_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    FOREIGN KEY (world_id) REFERENCES users(id) ON DELETE CASCADE
  )`,
  `CREATE INDEX IF NOT EXISTS account_worlds_world_idx ON account_worlds (world_id)`,
  `CREATE TABLE IF NOT EXISTS sync_code_attempts (
    id TEXT PRIMARY KEY NOT NULL,
    client_hash TEXT NOT NULL,
    kind TEXT NOT NULL,
    created_at INTEGER NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sync_code_attempts_client_idx
   ON sync_code_attempts (client_hash, kind, created_at)`,
  // Trees anyone can open by their link. The same tree always has the same link.
  `CREATE TABLE IF NOT EXISTS shared_trees (
    code TEXT PRIMARY KEY NOT NULL,
    content_hash TEXT NOT NULL,
    document TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    opened_at INTEGER NOT NULL
  )`,
  `CREATE UNIQUE INDEX IF NOT EXISTS shared_trees_content_idx ON shared_trees (content_hash)`,
  `CREATE INDEX IF NOT EXISTS shared_trees_opened_idx ON shared_trees (opened_at)`,
] as const;

const initializedDatabases = new WeakMap<object, Promise<void>>();

/** Requires the `users` table; callers run `ensureUserAccountSchema` first. */
export function ensureAccountSyncSchema(db: D1Database): Promise<void> {
  const cached = initializedDatabases.get(db as object);
  if (cached) return cached;
  const operation = db
    .batch(accountSyncSchemaStatements.map(statement => db.prepare(statement)))
    .then(results => {
      if (results.some(result => !result.success)) {
        throw new Error('D1 reported an unsuccessful account-sync schema statement.');
      }
    })
    .catch(error => {
      initializedDatabases.delete(db as object);
      console.error('Account-sync schema initialization failed.', error);
      throw error;
    });
  initializedDatabases.set(db as object, operation);
  return operation;
}

/** Every sync row owned by one account, ordered so no statement depends on a later one. */
export function accountSyncDeletionStatements(
  db: D1Database,
  userId: string,
): D1PreparedStatement[] {
  return [
    db.prepare('DELETE FROM account_worlds WHERE user_id = ? OR world_id = ?').bind(userId, userId),
    db.prepare('DELETE FROM sync_worlds WHERE id = ?').bind(userId),
    db.prepare('DELETE FROM account_device_links WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM account_devices WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM account_tree_worlds WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM account_trees WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM account_records WHERE user_id = ?').bind(userId),
    db.prepare('DELETE FROM account_sync_state WHERE user_id = ?').bind(userId),
  ];
}
