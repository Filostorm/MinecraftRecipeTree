import {packNameKey, samePackName} from '../src/data/packName.ts';
import {type D1Database, methodNotAllowed, noStoreJson} from './datasetRuntime.ts';
import {
  MAX_SMALL_BODY_BYTES,
  RequestRefused,
  boundedText,
  clientAddress,
  displayCode,
  hashText,
  isRecord,
  normalizeCode,
  randomCode,
  randomSecret,
  readJsonBody,
  tooManyRequests,
} from './syncRequests.ts';

/**
 * Syncing with only a code.
 *
 * A world is one shared set of trees and recipe choices: every world of a pack, or a single one.
 * Minecraft makes it and shows its code; whoever types that code on the website, in the app or in
 * another game joins it and receives a device token of their own. No account is involved. An
 * account can remember worlds, which is only a way to carry their codes to its other devices.
 *
 * Each world owns a `users` row (provider 'world'), so trees, choices, revisions and tokens work
 * exactly as they do for an account.
 */

export const WORLD_CODE_LENGTH = 10;
export const MAX_WORLD_BYTES = 25 * 1_048_576;
const MAX_WORLD_DEVICES = 40;
const MAX_WORLDS_PER_ACCOUNT = 60;
const MAX_WORLD_TREES = 200;
/** The one-time codes of mods released before worlds existed. */
const LINK_CODE_LENGTH = 8;
const LIMIT_WINDOW_MS = 15 * 60 * 1000;
// A right code is never counted, so sharing one connection does not lock anyone out.
const MAX_WRONG_CODES = 10;
const MAX_NEW_WORLDS = 20;
const EMPTY_WORLD_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;
const KEY_SEPARATOR = '\u001f';
const VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,39}$/u;
const WORLD_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const LINK_DEVICE_NAME = /^Minecraft ([0-9A-Za-z][0-9A-Za-z._+-]{0,39}) · (.+)$/u;

interface WorldRow {
  id: string;
  code: string;
  minecraft_version: string;
  pack_name: string;
  world_name: string | null;
}

interface WorldCaller {
  userId: string;
  via: 'session' | 'device';
}

function worldRecord(row: WorldRow) {
  return {
    id: row.id,
    code: displayCode(row.code),
    minecraftVersion: row.minecraft_version,
    packName: row.pack_name,
    worldName: row.world_name,
  };
}

const WORLD_COLUMNS = 'w.id, w.code, w.minecraft_version, w.pack_name, w.world_name';

/** How much more a world may store; an account's own trees are bounded by their number alone. */
export async function worldStorageLeft(db: D1Database, ownerId: string): Promise<number> {
  const row = await db
    .prepare(
      `SELECT (SELECT SUM(byte_length) FROM account_trees WHERE user_id = w.id) AS bytes
       FROM sync_worlds w WHERE w.id = ?`,
    )
    .bind(ownerId)
    .first<{bytes: number | null}>();
  return row ? MAX_WORLD_BYTES - (row.bytes ?? 0) : Infinity;
}

async function overLimit(
  db: D1Database,
  clientHash: string,
  kind: 'new' | 'wrong',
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

async function recordAttempt(
  db: D1Database,
  clientHash: string,
  kind: 'new' | 'wrong',
  now: number,
): Promise<void> {
  const results = await db.batch([
    db.prepare('DELETE FROM sync_code_attempts WHERE created_at < ?').bind(now - LIMIT_WINDOW_MS),
    db
      .prepare('INSERT INTO sync_code_attempts (id, client_hash, kind, created_at) VALUES (?, ?, ?, ?)')
      .bind(crypto.randomUUID(), clientHash, kind, now),
  ]);
  // An attempt that cannot be counted cannot be limited.
  if (results.some(result => !result.success)) throw new Error('A sync code attempt could not be counted.');
}

async function requireClientHash(request: Request, url: URL): Promise<string> {
  const address = clientAddress(request, url);
  if (!address) {
    console.error('Sync codes cannot be rate limited because the client address is unavailable.');
    throw new RequestRefused('Syncing with a code is unavailable.', 503);
  }
  return hashText(`sync-world\n${address}`);
}

async function insertWorld(
  db: D1Database,
  world: {minecraftVersion: string; packName: string; worldName: string | null},
  now: number,
): Promise<WorldRow> {
  // Worlds nobody ever put anything in would otherwise pile up.
  const cleaned = await db
    .prepare(
      `DELETE FROM users WHERE id IN (
         SELECT u.id FROM users u WHERE u.provider = 'world' AND u.created_at < ?
           AND NOT EXISTS (SELECT 1 FROM account_trees t WHERE t.user_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM account_records r WHERE r.user_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM account_worlds a WHERE a.world_id = u.id)
           AND NOT EXISTS (SELECT 1 FROM account_devices d WHERE d.user_id = u.id AND d.last_used_at >= ?)
         LIMIT 5)`,
    )
    .bind(now - EMPTY_WORLD_LIFETIME_MS, now - EMPTY_WORLD_LIFETIME_MS)
    .run();
  if (!cleaned.success) console.warn('Unused sync worlds could not be removed.');
  const id = crypto.randomUUID();
  const name = world.worldName ? `${world.packName} · ${world.worldName}` : world.packName;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const code = randomCode(WORLD_CODE_LENGTH);
    const taken = await db.prepare('SELECT id FROM sync_worlds WHERE code = ? LIMIT 1').bind(code).first();
    if (taken) continue;
    const saved = await db.batch([
      db
        .prepare(
          `INSERT INTO users (id, provider, provider_user_id, display_name, created_at, updated_at)
           VALUES (?, 'world', ?, ?, ?, ?)`,
        )
        .bind(id, id, name, now, now),
      db
        .prepare(
          `INSERT INTO sync_worlds (id, code, minecraft_version, pack_name, world_name, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
        )
        .bind(id, code, world.minecraftVersion, world.packName, world.worldName, now),
    ]);
    if (saved.some(result => !result.success)) throw new Error('A sync world could not be saved.');
    return {
      id,
      code,
      minecraft_version: world.minecraftVersion,
      pack_name: world.packName,
      world_name: world.worldName,
    };
  }
  throw new Error('A unique sync code could not be allocated.');
}

async function addDevice(
  db: D1Database,
  worldId: string,
  prefix: 'mrtd_' | 'mrtv_',
  name: string,
  now: number,
): Promise<string> {
  const token = `${prefix}${randomSecret()}`;
  const results = await db.batch([
    // A browser that cleared its storage never says goodbye, so the longest unused one makes room.
    db
      .prepare(
        `DELETE FROM account_devices WHERE id IN (
           SELECT id FROM account_devices WHERE user_id = ?
           ORDER BY last_used_at DESC, created_at DESC LIMIT -1 OFFSET ?)`,
      )
      .bind(worldId, MAX_WORLD_DEVICES - 1),
    db
      .prepare(
        `INSERT INTO account_devices (id, user_id, token_hash, name, created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(crypto.randomUUID(), worldId, await hashText(token), name, now, now),
  ]);
  if (results.some(result => !result.success)) throw new Error('A sync device could not be saved.');
  return token;
}

async function createWorld(request: Request, db: D1Database, url: URL): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (
    !isRecord(body) ||
    !boundedText(body.deviceName, 80) ||
    typeof body.minecraftVersion !== 'string' ||
    !VERSION_PATTERN.test(body.minecraftVersion) ||
    !boundedText(body.packName, 160) ||
    (body.worldName !== null && !boundedText(body.worldName, 80))
  ) {
    return noStoreJson({error: 'A device name, a Minecraft version and a pack are required.'}, 400);
  }
  const clientHash = await requireClientHash(request, url);
  const now = Date.now();
  if (await overLimit(db, clientHash, 'new', MAX_NEW_WORLDS, now)) {
    return tooManyRequests('Too many new codes. Try again in a few minutes.', LIMIT_WINDOW_MS);
  }
  await recordAttempt(db, clientHash, 'new', now);
  const world = await insertWorld(
    db,
    {
      minecraftVersion: body.minecraftVersion,
      packName: body.packName,
      worldName: body.worldName as string | null,
    },
    now,
  );
  const token = await addDevice(db, world.id, 'mrtd_', body.deviceName, now);
  return noStoreJson({world: worldRecord(world), token});
}

/**
 * A mod released before worlds existed shows a one-time code and waits for an owner. Giving it a
 * new world as that owner lets it sync without an account too.
 */
async function worldForLinkCode(db: D1Database, code: string, now: number): Promise<WorldRow | null> {
  const link = await db
    .prepare(
      `SELECT device_name FROM account_device_links
       WHERE user_code = ? AND user_id IS NULL AND expires_at > ? LIMIT 1`,
    )
    .bind(code, now)
    .first<{device_name: string}>();
  const named = link && LINK_DEVICE_NAME.exec(link.device_name);
  if (!named) return null;
  const world = await insertWorld(
    db,
    {minecraftVersion: named[1], packName: named[2], worldName: null},
    now,
  );
  const approved = await db
    .prepare(
      `UPDATE account_device_links SET user_id = ?
       WHERE user_code = ? AND user_id IS NULL AND expires_at > ?`,
    )
    .bind(world.id, code, now)
    .run();
  if (!approved.success) throw new Error('A sync link approval could not be saved.');
  return (approved.meta?.changes ?? 0) === 1 ? world : null;
}

async function joinWorld(
  request: Request,
  db: D1Database,
  url: URL,
  caller: WorldCaller | null,
): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (
    !isRecord(body) ||
    !boundedText(body.deviceName, 80) ||
    (body.client !== 'minecraft' && body.client !== 'viewer')
  ) {
    return noStoreJson({error: 'A code and a device name are required.'}, 400);
  }
  const viewer = body.client === 'viewer';
  const clientHash = await requireClientHash(request, url);
  const now = Date.now();
  if (await overLimit(db, clientHash, 'wrong', MAX_WRONG_CODES, now)) {
    return tooManyRequests('Too many wrong codes. Try again in a few minutes.', LIMIT_WINDOW_MS);
  }
  const code = normalizeCode(body.code, WORLD_CODE_LENGTH);
  const linkCode = viewer ? normalizeCode(body.code, LINK_CODE_LENGTH) : null;
  const world = code
    ? await db
        .prepare(`SELECT ${WORLD_COLUMNS} FROM sync_worlds w WHERE w.code = ? LIMIT 1`)
        .bind(code)
        .first<WorldRow>()
    : linkCode
      ? await worldForLinkCode(db, linkCode, now)
      : null;
  if (!world) {
    await recordAttempt(db, clientHash, 'wrong', now);
    return noStoreJson(
      {error: 'No world has that code. Check it against the one Minecraft shows.'},
      404,
    );
  }
  if (
    !viewer &&
    (world.minecraft_version !== body.minecraftVersion ||
      typeof body.packName !== 'string' ||
      !samePackName(world.pack_name, body.packName))
  ) {
    return noStoreJson(
      {error: `That code is for ${world.pack_name} on Minecraft ${world.minecraft_version}.`},
      409,
    );
  }
  const token = await addDevice(db, world.id, viewer ? 'mrtv_' : 'mrtd_', body.deviceName, now);
  if (viewer && caller?.via === 'session') await rememberWorld(db, caller.userId, world, now);
  return noStoreJson({world: worldRecord(world), token});
}

/** Adds a world to an account. The account's trees for that pack join it the first time. */
async function rememberWorld(
  db: D1Database,
  userId: string,
  world: WorldRow,
  now: number,
): Promise<void> {
  const counted = await db
    .prepare('SELECT COUNT(*) AS count FROM account_worlds WHERE user_id = ?')
    .bind(userId)
    .first<{count: number}>();
  if ((counted?.count ?? 0) >= MAX_WORLDS_PER_ACCOUNT) {
    throw new RequestRefused(
      `An account can remember ${MAX_WORLDS_PER_ACCOUNT} worlds. Remove one first.`,
      409,
    );
  }
  const added = await db
    .prepare(
      `INSERT INTO account_worlds (user_id, world_id, added_at) VALUES (?, ?, ?)
       ON CONFLICT DO NOTHING`,
    )
    .bind(userId, world.id, now)
    .run();
  if (!added.success) throw new Error('A sync world could not be added to the account.');
  // A code for one world stays about that world; a code for the whole pack takes the pack's trees.
  if ((added.meta?.changes ?? 0) === 1 && world.world_name === null) {
    await copyPack(db, userId, world);
  }
}

function reserveRevisions(db: D1Database, ownerId: string, count: number) {
  return db
    .prepare(
      `INSERT INTO account_sync_state (user_id, revision) VALUES (?, ?)
       ON CONFLICT (user_id) DO UPDATE SET revision = revision + excluded.revision`,
    )
    .bind(ownerId, count);
}

async function copyPack(db: D1Database, userId: string, world: WorldRow): Promise<void> {
  const own = await db
    .prepare(
      `SELECT tree_id, pack_name, byte_length FROM account_trees
       WHERE user_id = ? AND deleted = 0 AND minecraft_version = ? AND pack_name IS NOT NULL
       ORDER BY revision DESC`,
    )
    .bind(userId, world.minecraft_version)
    .all<{tree_id: string; pack_name: string; byte_length: number}>();
  if (!own.success) throw new Error('The account trees of a pack could not be read.');
  const held = await db
    .prepare('SELECT COUNT(*) AS count FROM account_trees WHERE user_id = ? AND deleted = 0')
    .bind(world.id)
    .first<{count: number}>();
  let room = MAX_WORLD_TREES - (held?.count ?? 0);
  let bytes = await worldStorageLeft(db, world.id);
  const trees: string[] = [];
  for (const tree of own.results ?? []) {
    if (!samePackName(tree.pack_name, world.pack_name)) continue;
    if (room < 1 || tree.byte_length > bytes) break;
    room -= 1;
    bytes -= tree.byte_length;
    trees.push(tree.tree_id);
  }
  const choicePrefix = `${world.minecraft_version}${KEY_SEPARATOR}${packNameKey(world.pack_name)}${KEY_SEPARATOR}`;
  const choices = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM account_records
       WHERE user_id = ? AND kind = 'choice' AND deleted = 0 AND substr(record_key, 1, ?) = ?`,
    )
    .bind(userId, choicePrefix.length, choicePrefix)
    .first<{count: number}>();
  const choiceCount = choices?.count ?? 0;
  const statements = [];
  if (trees.length > 0) {
    statements.push(
      reserveRevisions(db, world.id, trees.length),
      db
        .prepare(
          `INSERT INTO account_trees
             (user_id, tree_id, revision, deleted, minecraft_version, pack_name, root_key, source,
              document, byte_length, updated_at)
           SELECT ?, t.tree_id, state.revision - ? + ROW_NUMBER() OVER (ORDER BY t.revision), 0,
                  t.minecraft_version, t.pack_name, t.root_key, t.source, t.document, t.byte_length,
                  t.updated_at
           FROM account_trees t JOIN account_sync_state state ON state.user_id = ?
           WHERE t.user_id = ? AND t.deleted = 0 AND t.tree_id IN (SELECT value FROM json_each(?))
           ON CONFLICT DO NOTHING`,
        )
        .bind(world.id, trees.length, world.id, userId, JSON.stringify(trees)),
    );
  }
  if (choiceCount > 0) {
    statements.push(
      reserveRevisions(db, world.id, choiceCount),
      db
        .prepare(
          `INSERT INTO account_records
             (user_id, kind, record_key, revision, deleted, value, source, updated_at)
           SELECT ?, 'choice', r.record_key,
                  state.revision - ? + ROW_NUMBER() OVER (ORDER BY r.revision), 0, r.value, r.source,
                  r.updated_at
           FROM account_records r JOIN account_sync_state state ON state.user_id = ?
           WHERE r.user_id = ? AND r.kind = 'choice' AND r.deleted = 0
             AND substr(r.record_key, 1, ?) = ?
           LIMIT ?
           ON CONFLICT DO NOTHING`,
        )
        .bind(world.id, choiceCount, world.id, userId, choicePrefix.length, choicePrefix, choiceCount),
    );
  }
  if (statements.length === 0) return;
  const results = await db.batch(statements);
  if (results.some(result => !result.success)) {
    throw new Error('The account trees of a pack could not be added to a sync world.');
  }
}

async function accountWorlds(db: D1Database, userId: string): Promise<Response> {
  const rows = await db
    .prepare(
      `SELECT ${WORLD_COLUMNS} FROM account_worlds a JOIN sync_worlds w ON w.id = a.world_id
       WHERE a.user_id = ? ORDER BY a.added_at DESC LIMIT ?`,
    )
    .bind(userId, MAX_WORLDS_PER_ACCOUNT)
    .all<WorldRow>();
  if (!rows.success) throw new Error('The worlds of an account could not be read.');
  return noStoreJson({worlds: (rows.results ?? []).map(worldRecord)});
}

/** Worlds this device joined before signing in become part of the account. */
async function rememberWorlds(request: Request, db: D1Database, userId: string): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  const codes = isRecord(body) && Array.isArray(body.codes) ? body.codes : null;
  // Each world can take several queries, and one request may run only 50.
  if (!codes || codes.length < 1 || codes.length > 3) {
    return noStoreJson({error: 'Send between 1 and 3 codes.'}, 400);
  }
  for (const value of codes) {
    const code = normalizeCode(value, WORLD_CODE_LENGTH);
    const world = code && await db
      .prepare(`SELECT ${WORLD_COLUMNS} FROM sync_worlds w WHERE w.code = ? LIMIT 1`)
      .bind(code)
      .first<WorldRow>();
    if (world) await rememberWorld(db, userId, world, Date.now());
  }
  return accountWorlds(db, userId);
}

/** A world nobody can reach any more is deleted with everything in it. */
function deleteUnreachable(db: D1Database, worldId: string) {
  return db
    .prepare(
      `DELETE FROM users WHERE id = ? AND provider = 'world'
         AND NOT EXISTS (SELECT 1 FROM account_devices WHERE user_id = users.id)
         AND NOT EXISTS (SELECT 1 FROM account_worlds WHERE world_id = users.id)`,
    )
    .bind(worldId);
}

async function leave(db: D1Database, remove: ReturnType<D1Database['prepare']>, worldId: string) {
  const [removed, cleaned] = await db.batch([remove, deleteUnreachable(db, worldId)]);
  if (!removed.success || !cleaned.success) throw new Error('A sync world could not be left.');
  if ((removed.meta?.changes ?? 0) !== 1) return noStoreJson({error: 'Not found.'}, 404);
  return noStoreJson({removed: true});
}

/** `route` is what follows `/api/sync/worlds`. The caller has checked a session's origin. */
export async function handleSyncWorlds(
  request: Request,
  db: D1Database,
  url: URL,
  route: string,
  caller: WorldCaller | null,
): Promise<Response> {
  const userId = caller?.via === 'session' ? caller.userId : null;
  const unauthenticated = () => noStoreJson({error: 'Your account session is invalid or expired.'}, 401);
  if (route === '') {
    if (request.method === 'POST') return createWorld(request, db, url);
    if (request.method !== 'GET') return methodNotAllowed('GET, POST');
    return userId ? accountWorlds(db, userId) : unauthenticated();
  }
  if (route === '/join') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return joinWorld(request, db, url, caller);
  }
  if (route === '/remember') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return userId ? rememberWorlds(request, db, userId) : unauthenticated();
  }
  if (request.method !== 'DELETE') return methodNotAllowed('DELETE');
  if (route === '/current') {
    // The token itself says which device is leaving.
    const token = /^Bearer (mrt[dv]_[A-Za-z0-9_-]{43})$/u.exec(request.headers.get('authorization') ?? '')?.[1];
    if (!caller || !token) return unauthenticated();
    const tokenHash = await hashText(token);
    return leave(db, db.prepare('DELETE FROM account_devices WHERE token_hash = ?').bind(tokenHash), caller.userId);
  }
  const worldId = route.slice(1);
  if (!WORLD_ID_PATTERN.test(worldId)) return noStoreJson({error: 'Not found.'}, 404);
  if (!userId) return unauthenticated();
  return leave(
    db,
    db.prepare('DELETE FROM account_worlds WHERE user_id = ? AND world_id = ?').bind(userId, worldId),
    worldId,
  );
}
