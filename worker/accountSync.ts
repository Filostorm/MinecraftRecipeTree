import {
  type D1Database,
  type DatasetRuntime,
  methodNotAllowed,
  noStoreJson,
  sha256Hex,
} from './datasetRuntime.ts';
import {ensureAccountSyncSchema} from './accountSyncSchema.ts';
import {currentUser, ensureUserAccountSchema} from './userAccounts.ts';
import {
  MAX_RECORDS_BODY_BYTES,
  RecordRequestRefused,
  pullRecords,
  pushRecords,
} from './accountRecords.ts';

export const ACCOUNT_SYNC_ROUTE_PREFIX = '/api/sync/';
/** The short address the mod shows; the app itself reads the code from `/?link=`. */
export const ACCOUNT_LINK_PAGE = '/link';

/** Sends `/link?code=XXXX-XXXX` to the app, dropping anything that is not a link code. */
export function accountLinkRedirect(url: URL): Response {
  const target = new URL('/', url.origin);
  const code = url.searchParams.get('code') ?? '';
  if (/^[A-Za-z0-9-]{8,12}$/.test(code)) target.searchParams.set('link', code.toUpperCase());
  return new Response(null, {
    status: 302,
    headers: {Location: target.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'},
  });
}
export const DEVICE_TOKEN_PREFIX = 'mrtd_';

/** Matches the portable `.mrtree.json` limit so any shareable tree can also be synced. */
export const MAX_SYNC_TREE_BYTES = 1_048_576;
export const MAX_SYNC_TREE_SELECTIONS = 2048;
export const MAX_SYNC_TREES_PER_ACCOUNT = 200;
export const MAX_SYNC_PUSH_CHANGES = 8;
export const MAX_SYNC_DEVICES_PER_ACCOUNT = 10;
// Free-tier D1 Workers allow 50 queries per invocation. A full push batch spends at most three
// per change (revision bump, guarded write, conflict read) on top of authentication.
const MAX_PUSH_BODY_BYTES = 4 * 1_048_576 + 64 * 1024;
const MAX_SMALL_BODY_BYTES = 4 * 1024;
const PULL_PAGE_TREES = 25;
const PULL_SUMMARY_PAGE_TREES = 100;
const PULL_PAGE_BYTES = 2 * 1_048_576;
const LINK_LIFETIME_MS = 10 * 60 * 1000;
const LINK_POLL_INTERVAL_SECONDS = 5;
const LINK_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const LINK_RATE_LIMIT_MAX_STARTS = 6;
const DEVICE_LAST_USED_GRANULARITY_MS = 60 * 60 * 1000;
const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;

const TREE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;
const DEVICE_ID_PATTERN = TREE_ID_PATTERN;
const DEVICE_TOKEN_PATTERN = /^Bearer (mrtd_[A-Za-z0-9_-]{43})$/u;
const DEVICE_CODE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
/** No vowels (no accidental words) and no characters that read alike in the Minecraft font. */
const USER_CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';
const USER_CODE_LENGTH = 8;
const UNSAFE_TEXT_PATTERN = /[\u0000-\u001f\u007f-\u009f؜​-‏‪-‮⁠-⁩﻿]/u;
const SESSION_SOURCES = new Set(['web', 'ios', 'android']);

interface SyncCaller {
  userId: string;
  displayName: string;
  via: 'session' | 'device';
}

interface TreeRow {
  tree_id: string;
  revision: number;
  deleted: number;
  source: string;
  document: string | null;
  updated_at: number;
}

interface TreeChange {
  id: string;
  baseRevision: number;
  /** Serialized portable tree, or null for a deletion. */
  document: string | null;
  minecraftVersion: string;
  packName: string | null;
  rootKey: string;
}

class RequestRefused extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value: unknown, maximum: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maximum &&
    !UNSAFE_TEXT_PATTERN.test(value)
  );
}

function requestOriginAllowed(request: Request, url: URL): boolean {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).origin === url.origin;
  } catch {
    return false;
  }
}

function base64Url(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

function randomSecret(): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function randomUserCode(): string {
  // Rejection sampling keeps every alphabet character equally likely.
  const limit = 256 - (256 % USER_CODE_ALPHABET.length);
  let code = '';
  while (code.length < USER_CODE_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(USER_CODE_LENGTH * 2))) {
      if (byte >= limit) continue;
      code += USER_CODE_ALPHABET[byte % USER_CODE_ALPHABET.length];
      if (code.length === USER_CODE_LENGTH) break;
    }
  }
  return code;
}

export function normalizeUserCode(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.toUpperCase().replace(/[\s-]/gu, '');
  if (code.length !== USER_CODE_LENGTH) return null;
  return [...code].every(character => USER_CODE_ALPHABET.includes(character)) ? code : null;
}

function displayUserCode(code: string): string {
  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function hashText(value: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(value));
}

/** Bound bytes while reading, not after allocating an untrusted request body. */
async function readJsonBody(request: Request, maximumBytes: number): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new RequestRefused('A JSON request body is required.', 415);
  }
  const reader = request.body?.getReader();
  if (!reader) throw new RequestRefused('A JSON request body is required.', 400);
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > maximumBytes) {
        await reader.cancel();
        throw new RequestRefused('The request body is too large.', 413);
      }
      chunks.push(next.value);
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)) as unknown;
  } catch {
    throw new RequestRefused('The request body is not valid UTF-8 JSON.', 400);
  }
}

/**
 * Check only what the server relies on. Each client validates the full portable-tree contract
 * before applying a document, and unknown fields (for example the mods' `reusableInputs`) must
 * survive a round trip through an account.
 */
export function describeTreeDocument(value: unknown): {
  serialized: string;
  minecraftVersion: string;
  packName: string | null;
  rootKey: string;
} {
  if (
    !isRecord(value) ||
    value.format !== 'minecraft-recipe-tree' ||
    value.version !== 1 ||
    !isRecord(value.pack) ||
    !boundedText(value.pack.minecraftVersion, 40) ||
    !boundedText(value.rootKey, 512) ||
    (value.direction !== 'inputs' && value.direction !== 'outputs') ||
    !Array.isArray(value.selections) ||
    value.selections.length > MAX_SYNC_TREE_SELECTIONS ||
    value.selections.some(selection => !isRecord(selection))
  ) {
    throw new Error('The tree is not a supported Minecraft Recipe Tree document.');
  }
  const packName = value.pack.name;
  if (packName !== undefined && !boundedText(packName, 160)) {
    throw new Error('The tree has an invalid pack name.');
  }
  const serialized = JSON.stringify(value);
  if (new TextEncoder().encode(serialized).byteLength > MAX_SYNC_TREE_BYTES) {
    throw new Error('The tree is larger than the 1 MiB sync limit.');
  }
  return {
    serialized,
    minecraftVersion: value.pack.minecraftVersion,
    packName: packName ?? null,
    rootKey: value.rootKey,
  };
}

function treeRecord(row: TreeRow) {
  return {
    id: row.tree_id,
    revision: row.revision,
    deleted: row.deleted === 1,
    source: row.source,
    updatedAt: row.updated_at,
    document: row.deleted === 1 || row.document === null
      ? null
      : (JSON.parse(row.document) as unknown),
  };
}

async function syncCaller(
  request: Request,
  runtime: DatasetRuntime,
  db: D1Database,
): Promise<SyncCaller | null> {
  const deviceToken = DEVICE_TOKEN_PATTERN.exec(request.headers.get('authorization') ?? '')?.[1];
  if (!deviceToken) {
    const user = await currentUser(request, runtime);
    return user ? {userId: user.id, displayName: user.displayName, via: 'session'} : null;
  }
  const row = await db
    .prepare(
      `SELECT d.id, d.user_id, d.last_used_at, u.display_name
       FROM account_devices d JOIN users u ON u.id = d.user_id
       WHERE d.token_hash = ? LIMIT 1`,
    )
    .bind(await hashText(deviceToken))
    .first<{id: string; user_id: string; last_used_at: number; display_name: string}>();
  if (!row) return null;
  const now = Date.now();
  if (now - row.last_used_at >= DEVICE_LAST_USED_GRANULARITY_MS) {
    const touched = await db
      .prepare('UPDATE account_devices SET last_used_at = ? WHERE id = ?')
      .bind(now, row.id)
      .run();
    if (!touched.success) console.warn('A sync device last-use time could not be saved.');
  }
  return {userId: row.user_id, displayName: row.display_name, via: 'device'};
}

interface TreeSummaryRow {
  tree_id: string;
  revision: number;
  deleted: number;
  source: string;
  minecraft_version: string;
  pack_name: string | null;
  root_key: string;
  byte_length: number;
  updated_at: number;
}

/** What changed, without the documents: enough for a phone or browser to list an account's trees. */
async function pullTreeSummaries(
  caller: SyncCaller,
  db: D1Database,
  since: number,
): Promise<Response> {
  const rows = await db
    .prepare(
      `SELECT tree_id, revision, deleted, source, minecraft_version, pack_name, root_key,
              byte_length, updated_at
       FROM account_trees
       WHERE user_id = ? AND revision > ? ORDER BY revision LIMIT ?`,
    )
    .bind(caller.userId, since, PULL_SUMMARY_PAGE_TREES + 1)
    .all<TreeSummaryRow>();
  if (!rows.success) throw new Error('Synced tree summaries could not be read.');
  const page = (rows.results ?? []).slice(0, PULL_SUMMARY_PAGE_TREES);
  return noStoreJson({
    cursor: page.length > 0 ? page[page.length - 1].revision : since,
    more: (rows.results ?? []).length > page.length,
    trees: page.map(row => ({
      id: row.tree_id,
      revision: row.revision,
      deleted: row.deleted === 1,
      source: row.source,
      updatedAt: row.updated_at,
      minecraftVersion: row.minecraft_version,
      packName: row.pack_name,
      rootKey: row.root_key,
      byteLength: row.byte_length,
    })),
  });
}

async function readTree(caller: SyncCaller, db: D1Database, treeId: string): Promise<Response> {
  if (!TREE_ID_PATTERN.test(treeId)) return noStoreJson({error: 'Not found.'}, 404);
  const row = await db
    .prepare(
      `SELECT tree_id, revision, deleted, source, document, updated_at FROM account_trees
       WHERE user_id = ? AND tree_id = ? LIMIT 1`,
    )
    .bind(caller.userId, treeId)
    .first<TreeRow>();
  if (!row) return noStoreJson({error: 'Not found.'}, 404);
  return noStoreJson({tree: treeRecord(row)});
}

async function pullTrees(caller: SyncCaller, db: D1Database, url: URL): Promise<Response> {
  const sinceText = url.searchParams.get('since') ?? '0';
  const documents = url.searchParams.get('documents') ?? '1';
  const known = (url.searchParams.has('since') ? 1 : 0) + (url.searchParams.has('documents') ? 1 : 0);
  if (
    !/^(?:0|[1-9]\d{0,15})$/u.test(sinceText) ||
    (documents !== '0' && documents !== '1') ||
    url.searchParams.size !== known
  ) {
    return noStoreJson({error: 'Invalid sync cursor.'}, 400);
  }
  const since = Number(sinceText);
  if (documents === '0') return pullTreeSummaries(caller, db, since);
  // Sizes first, so one page never loads more document bytes than it will return.
  const sizes = await db
    .prepare(
      `SELECT revision, byte_length FROM account_trees
       WHERE user_id = ? AND revision > ? ORDER BY revision LIMIT ?`,
    )
    .bind(caller.userId, since, PULL_PAGE_TREES + 1)
    .all<{revision: number; byte_length: number}>();
  if (!sizes.success) throw new Error('Synced tree revisions could not be read.');
  const candidates = sizes.results ?? [];
  let pageBytes = 0;
  let pageLength = 0;
  for (const candidate of candidates.slice(0, PULL_PAGE_TREES)) {
    if (pageLength > 0 && pageBytes + candidate.byte_length > PULL_PAGE_BYTES) break;
    pageBytes += candidate.byte_length;
    pageLength += 1;
  }
  if (pageLength === 0) return noStoreJson({cursor: since, more: false, trees: []});
  const through = candidates[pageLength - 1].revision;
  const rows = await db
    .prepare(
      `SELECT tree_id, revision, deleted, source, document, updated_at FROM account_trees
       WHERE user_id = ? AND revision > ? AND revision <= ? ORDER BY revision`,
    )
    .bind(caller.userId, since, through)
    .all<TreeRow>();
  if (!rows.success) throw new Error('Synced trees could not be read.');
  // The cursor is the last revision actually returned, never the account counter: a write that
  // commits between the two reads then lands after the cursor instead of being skipped.
  return noStoreJson({
    cursor: through,
    more: candidates.length > pageLength,
    trees: (rows.results ?? []).map(treeRecord),
  });
}

function requireChanges(body: unknown): TreeChange[] {
  if (!isRecord(body) || !Array.isArray(body.changes)) {
    throw new RequestRefused('Expected a list of tree changes.', 400);
  }
  if (body.changes.length < 1 || body.changes.length > MAX_SYNC_PUSH_CHANGES) {
    throw new RequestRefused(`Send between 1 and ${MAX_SYNC_PUSH_CHANGES} tree changes.`, 400);
  }
  const seen = new Set<string>();
  return body.changes.map((value, index) => {
    if (
      !isRecord(value) ||
      typeof value.id !== 'string' ||
      !TREE_ID_PATTERN.test(value.id) ||
      seen.has(value.id) ||
      typeof value.baseRevision !== 'number' ||
      !Number.isSafeInteger(value.baseRevision) ||
      value.baseRevision < 0 ||
      (value.document === null && value.baseRevision === 0)
    ) {
      throw new RequestRefused(`Tree change ${index} is invalid.`, 400);
    }
    seen.add(value.id);
    if (value.document === null) {
      return {
        id: value.id,
        baseRevision: value.baseRevision,
        document: null,
        minecraftVersion: '',
        packName: null,
        rootKey: '',
      };
    }
    try {
      const described = describeTreeDocument(value.document);
      return {
        id: value.id,
        baseRevision: value.baseRevision,
        document: described.serialized,
        minecraftVersion: described.minecraftVersion,
        packName: described.packName,
        rootKey: described.rootKey,
      };
    } catch (error) {
      throw new RequestRefused(
        `Tree change ${index}: ${error instanceof Error ? error.message : 'invalid document.'}`,
        400,
      );
    }
  });
}

async function writeChange(
  db: D1Database,
  caller: SyncCaller,
  source: string,
  change: TreeChange,
  now: number,
): Promise<{status: 'saved'; revision: number} | {status: 'conflict'}> {
  // One atomic batch: the account counter moves and the guarded write uses that exact value, so
  // revisions become visible in the same order they were assigned.
  const bump = db
    .prepare(
      `INSERT INTO account_sync_state (user_id, revision) VALUES (?, 1)
       ON CONFLICT (user_id) DO UPDATE SET revision = revision + 1
       RETURNING revision`,
    )
    .bind(caller.userId);
  const byteLength = change.document === null
    ? 0
    : new TextEncoder().encode(change.document).byteLength;
  const write = change.baseRevision === 0
    ? db
        .prepare(
          `INSERT INTO account_trees
             (user_id, tree_id, revision, deleted, minecraft_version, pack_name, root_key,
              source, document, byte_length, updated_at)
           SELECT ?, ?, state.revision, 0, ?, ?, ?, ?, ?, ?, ?
           FROM account_sync_state state WHERE state.user_id = ?
           ON CONFLICT (user_id, tree_id) DO NOTHING`,
        )
        .bind(
          caller.userId,
          change.id,
          change.minecraftVersion,
          change.packName,
          change.rootKey,
          source,
          change.document,
          byteLength,
          now,
          caller.userId,
        )
    : change.document === null
      ? db
          .prepare(
            `UPDATE account_trees
             SET revision = (SELECT revision FROM account_sync_state WHERE user_id = ?),
                 deleted = 1, document = NULL, byte_length = 0, source = ?, updated_at = ?
             WHERE user_id = ? AND tree_id = ? AND revision = ?`,
          )
          .bind(caller.userId, source, now, caller.userId, change.id, change.baseRevision)
      : db
          .prepare(
            `UPDATE account_trees
             SET revision = (SELECT revision FROM account_sync_state WHERE user_id = ?),
                 deleted = 0, minecraft_version = ?, pack_name = ?, root_key = ?, source = ?,
                 document = ?, byte_length = ?, updated_at = ?
             WHERE user_id = ? AND tree_id = ? AND revision = ?`,
          )
          .bind(
            caller.userId,
            change.minecraftVersion,
            change.packName,
            change.rootKey,
            source,
            change.document,
            byteLength,
            now,
            caller.userId,
            change.id,
            change.baseRevision,
          );
  const [bumped, written] = await db.batch([bump, write]);
  if (!bumped.success || !written.success) throw new Error('A synced tree could not be saved.');
  if ((written.meta?.changes ?? 0) !== 1) return {status: 'conflict'};
  const revision = (bumped.results?.[0] as {revision?: unknown} | undefined)?.revision;
  if (typeof revision !== 'number' || !Number.isSafeInteger(revision)) {
    throw new Error('D1 did not return the saved sync revision.');
  }
  return {status: 'saved', revision};
}

async function pushTrees(
  request: Request,
  caller: SyncCaller,
  db: D1Database,
): Promise<Response> {
  const body = await readJsonBody(request, MAX_PUSH_BODY_BYTES);
  const changes = requireChanges(body);
  let source = 'minecraft';
  if (caller.via === 'session') {
    const requested = isRecord(body) ? body.source : undefined;
    if (typeof requested !== 'string' || !SESSION_SOURCES.has(requested)) {
      return noStoreJson({error: 'Unknown sync source.'}, 400);
    }
    source = requested;
  }
  const now = Date.now();
  let liveTrees = 0;
  if (changes.some(change => change.baseRevision === 0)) {
    const counted = await db
      .prepare('SELECT COUNT(*) AS count FROM account_trees WHERE user_id = ? AND deleted = 0')
      .bind(caller.userId)
      .first<{count: number}>();
    liveTrees = counted?.count ?? 0;
  }
  const results: unknown[] = [];
  for (const change of changes) {
    if (change.baseRevision === 0 && liveTrees >= MAX_SYNC_TREES_PER_ACCOUNT) {
      results.push({id: change.id, status: 'limit'});
      continue;
    }
    const outcome = await writeChange(db, caller, source, change, now);
    if (outcome.status === 'saved') {
      if (change.baseRevision === 0) liveTrees += 1;
      results.push({id: change.id, status: 'saved', revision: outcome.revision});
      continue;
    }
    const current = await db
      .prepare(
        `SELECT tree_id, revision, deleted, source, document, updated_at FROM account_trees
         WHERE user_id = ? AND tree_id = ? LIMIT 1`,
      )
      .bind(caller.userId, change.id)
      .first<TreeRow>();
    // A retry after a lost response finds its own write already stored. That is not a conflict.
    if (
      current &&
      (current.deleted === 1) === (change.document === null) &&
      current.document === change.document
    ) {
      results.push({id: change.id, status: 'saved', revision: current.revision});
      continue;
    }
    results.push({
      id: change.id,
      status: 'conflict',
      current: current ? treeRecord(current) : null,
    });
  }
  if (changes.some(change => change.document === null)) {
    const pruned = await db
      .prepare('DELETE FROM account_trees WHERE user_id = ? AND deleted = 1 AND updated_at < ?')
      .bind(caller.userId, now - TOMBSTONE_RETENTION_MS)
      .run();
    if (!pruned.success) console.warn('Expired sync tombstones could not be pruned.');
  }
  return noStoreJson({results});
}

function clientAddress(request: Request, url: URL): string | null {
  const connectingIp = request.headers.get('cf-connecting-ip')?.trim();
  if (connectingIp) return connectingIp;
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return 'local-development';
  return null;
}

async function startLink(request: Request, db: D1Database, url: URL): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (!isRecord(body) || !boundedText(body.deviceName, 80)) {
    return noStoreJson({error: 'A device name is required.'}, 400);
  }
  const address = clientAddress(request, url);
  if (!address) {
    console.error('A sync link cannot be rate limited because the client address is unavailable.');
    return noStoreJson({error: 'Account linking is unavailable.'}, 503);
  }
  const clientHash = await hashText(`sync-link\n${address}`);
  const now = Date.now();
  const cleaned = await db
    .prepare('DELETE FROM account_device_links WHERE created_at < ?')
    .bind(now - LINK_RATE_LIMIT_WINDOW_MS)
    .run();
  if (!cleaned.success) console.warn('Expired sync link requests could not be removed.');
  const recent = await db
    .prepare(
      `SELECT COUNT(*) AS count FROM account_device_links
       WHERE client_hash = ? AND created_at >= ?`,
    )
    .bind(clientHash, now - LINK_RATE_LIMIT_WINDOW_MS)
    .first<{count: number}>();
  if ((recent?.count ?? 0) >= LINK_RATE_LIMIT_MAX_STARTS) {
    return new Response(`${JSON.stringify({error: 'Too many link requests. Try again later.'})}\n`, {
      status: 429,
      headers: {
        'Cache-Control': 'no-store',
        'Content-Type': 'application/json; charset=utf-8',
        'Retry-After': String(Math.ceil(LINK_RATE_LIMIT_WINDOW_MS / 1000)),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }
  const deviceCode = randomSecret();
  const deviceCodeHash = await hashText(deviceCode);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const userCode = randomUserCode();
    const inserted = await db
      .prepare(
        `INSERT INTO account_device_links
           (device_code_hash, user_code, device_name, client_hash, user_id, created_at, expires_at)
         VALUES (?, ?, ?, ?, NULL, ?, ?)
         ON CONFLICT DO NOTHING`,
      )
      .bind(deviceCodeHash, userCode, body.deviceName, clientHash, now, now + LINK_LIFETIME_MS)
      .run();
    if (!inserted.success) throw new Error('A sync link request could not be saved.');
    if ((inserted.meta?.changes ?? 0) !== 1) continue;
    const display = displayUserCode(userCode);
    return noStoreJson({
      deviceCode,
      userCode: display,
      verificationUrl: `${url.origin}/link?code=${display}`,
      expiresIn: Math.floor(LINK_LIFETIME_MS / 1000),
      interval: LINK_POLL_INTERVAL_SECONDS,
    });
  }
  throw new Error('A unique sync link code could not be allocated.');
}

async function pollLink(request: Request, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (
    !isRecord(body) ||
    typeof body.deviceCode !== 'string' ||
    !DEVICE_CODE_PATTERN.test(body.deviceCode)
  ) {
    return noStoreJson({error: 'Invalid device code.'}, 400);
  }
  const deviceCodeHash = await hashText(body.deviceCode);
  const now = Date.now();
  const link = await db
    .prepare(
      `SELECT user_id, expires_at FROM account_device_links
       WHERE device_code_hash = ? LIMIT 1`,
    )
    .bind(deviceCodeHash)
    .first<{user_id: string | null; expires_at: number}>();
  if (!link || link.expires_at <= now) return noStoreJson({status: 'expired'}, 410);
  if (!link.user_id) return noStoreJson({status: 'pending'});
  // Deleting the approved request is the claim: concurrent polls cannot both mint a token.
  const claimed = await db
    .prepare(
      `DELETE FROM account_device_links
       WHERE device_code_hash = ? AND user_id IS NOT NULL
       RETURNING user_id, device_name`,
    )
    .bind(deviceCodeHash)
    .all<{user_id: string; device_name: string}>();
  const claim = claimed.results?.[0];
  if (!claimed.success || !claim) return noStoreJson({status: 'expired'}, 410);
  const owner = await db
    .prepare('SELECT display_name FROM users WHERE id = ? LIMIT 1')
    .bind(claim.user_id)
    .first<{display_name: string}>();
  if (!owner) return noStoreJson({status: 'expired'}, 410);
  // Only the hash is stored. A token lost in transit cannot be recovered; the device links again.
  const token = `${DEVICE_TOKEN_PREFIX}${randomSecret()}`;
  const saved = await db
    .prepare(
      `INSERT INTO account_devices (id, user_id, token_hash, name, created_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(crypto.randomUUID(), claim.user_id, await hashText(token), claim.device_name, now, now)
    .run();
  if (!saved.success) throw new Error('A linked sync device could not be saved.');
  return noStoreJson({status: 'approved', token, displayName: owner.display_name});
}

async function describeLink(caller: SyncCaller, db: D1Database, url: URL): Promise<Response> {
  const userCode = normalizeUserCode(url.searchParams.get('code'));
  if (!userCode) return noStoreJson({error: 'That link code is not valid.'}, 400);
  const link = await db
    .prepare(
      `SELECT device_name, expires_at FROM account_device_links
       WHERE user_code = ? AND user_id IS NULL AND expires_at > ? LIMIT 1`,
    )
    .bind(userCode, Date.now())
    .first<{device_name: string; expires_at: number}>();
  if (!link) return noStoreJson({error: 'That link code has expired or was already used.'}, 404);
  return noStoreJson({
    deviceName: link.device_name,
    expiresAt: link.expires_at,
    account: caller.displayName,
  });
}

async function approveLink(request: Request, caller: SyncCaller, db: D1Database): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  const userCode = normalizeUserCode(isRecord(body) ? body.userCode : undefined);
  if (!userCode) return noStoreJson({error: 'That link code is not valid.'}, 400);
  const devices = await db
    .prepare('SELECT COUNT(*) AS count FROM account_devices WHERE user_id = ?')
    .bind(caller.userId)
    .first<{count: number}>();
  if ((devices?.count ?? 0) >= MAX_SYNC_DEVICES_PER_ACCOUNT) {
    return noStoreJson(
      {error: `An account can link ${MAX_SYNC_DEVICES_PER_ACCOUNT} devices. Remove one first.`},
      409,
    );
  }
  const approved = await db
    .prepare(
      `UPDATE account_device_links SET user_id = ?
       WHERE user_code = ? AND user_id IS NULL AND expires_at > ?`,
    )
    .bind(caller.userId, userCode, Date.now())
    .run();
  if (!approved.success) throw new Error('A sync link approval could not be saved.');
  if ((approved.meta?.changes ?? 0) !== 1) {
    return noStoreJson({error: 'That link code has expired or was already used.'}, 404);
  }
  return noStoreJson({approved: true});
}

async function listDevices(caller: SyncCaller, db: D1Database): Promise<Response> {
  const rows = await db
    .prepare(
      `SELECT id, name, created_at, last_used_at FROM account_devices
       WHERE user_id = ? ORDER BY created_at DESC LIMIT ?`,
    )
    .bind(caller.userId, MAX_SYNC_DEVICES_PER_ACCOUNT)
    .all<{id: string; name: string; created_at: number; last_used_at: number}>();
  if (!rows.success) throw new Error('Linked sync devices could not be read.');
  return noStoreJson({
    devices: (rows.results ?? []).map(row => ({
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    })),
  });
}

async function removeDevice(caller: SyncCaller, db: D1Database, deviceId: string): Promise<Response> {
  if (!DEVICE_ID_PATTERN.test(deviceId)) return noStoreJson({error: 'Not found.'}, 404);
  const removed = await db
    .prepare('DELETE FROM account_devices WHERE id = ? AND user_id = ?')
    .bind(deviceId, caller.userId)
    .run();
  if (!removed.success) throw new Error('A linked sync device could not be removed.');
  if ((removed.meta?.changes ?? 0) !== 1) return noStoreJson({error: 'Not found.'}, 404);
  return noStoreJson({removed: true});
}

const UNAUTHENTICATED = () =>
  noStoreJson({error: 'Your account session is invalid or expired.'}, 401);
const CROSS_ORIGIN = () =>
  noStoreJson({error: 'Cross-origin sync requests are not allowed.'}, 403);

export async function handleAccountSync(
  request: Request,
  runtime: DatasetRuntime,
  url: URL,
): Promise<Response> {
  const db = runtime.DB;
  if (!db) return noStoreJson({error: 'Account sync is unavailable.'}, 503);
  const route = url.pathname.slice(ACCOUNT_SYNC_ROUTE_PREFIX.length);
  try {
    await ensureUserAccountSchema(db);
    await ensureAccountSyncSchema(db);

    // The two device-side link steps carry no account credential by design.
    if (route === 'link/start') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return await startLink(request, db, url);
    }
    if (route === 'link/poll') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return await pollLink(request, db);
    }

    if (route === 'trees') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return methodNotAllowed('GET, POST');
      }
      const caller = await syncCaller(request, runtime, db);
      if (!caller) return UNAUTHENTICATED();
      if (request.method === 'GET') return await pullTrees(caller, db, url);
      // A linked device presents its own secret; a browser session must also prove its origin.
      if (caller.via === 'session' && !requestOriginAllowed(request, url)) return CROSS_ORIGIN();
      return await pushTrees(request, caller, db);
    }

    if (route === 'records') {
      if (request.method !== 'GET' && request.method !== 'POST') {
        return methodNotAllowed('GET, POST');
      }
      const caller = await syncCaller(request, runtime, db);
      if (!caller) return UNAUTHENTICATED();
      if (request.method === 'GET') return await pullRecords(caller, db, url);
      if (caller.via === 'session' && !requestOriginAllowed(request, url)) return CROSS_ORIGIN();
      const body = await readJsonBody(request, MAX_RECORDS_BODY_BYTES);
      let source = 'minecraft';
      if (caller.via === 'session') {
        const requested = isRecord(body) ? body.source : undefined;
        if (typeof requested !== 'string' || !SESSION_SOURCES.has(requested)) {
          return noStoreJson({error: 'Unknown sync source.'}, 400);
        }
        source = requested;
      }
      return await pushRecords(body, caller, source, db);
    }

    if (route.startsWith('trees/')) {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      const caller = await syncCaller(request, runtime, db);
      if (!caller) return UNAUTHENTICATED();
      return await readTree(caller, db, route.slice('trees/'.length));
    }

    // Everything below manages linked devices and is limited to a signed-in account session.
    const deviceRoute = route === 'devices' || route.startsWith('devices/');
    if (route !== 'link/request' && route !== 'link/approve' && !deviceRoute) {
      return noStoreJson({error: 'Not found.'}, 404);
    }
    const caller = await syncCaller(request, runtime, db);
    if (!caller || caller.via !== 'session') return UNAUTHENTICATED();
    if (route === 'link/request') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return await describeLink(caller, db, url);
    }
    if (route === 'devices') {
      if (request.method !== 'GET') return methodNotAllowed('GET');
      return await listDevices(caller, db);
    }
    if (!requestOriginAllowed(request, url)) return CROSS_ORIGIN();
    if (route === 'link/approve') {
      if (request.method !== 'POST') return methodNotAllowed('POST');
      return await approveLink(request, caller, db);
    }
    if (request.method !== 'DELETE') return methodNotAllowed('DELETE');
    return await removeDevice(caller, db, route.slice('devices/'.length));
  } catch (error) {
    if (error instanceof RequestRefused) return noStoreJson({error: error.message}, error.status);
    if (error instanceof RecordRequestRefused) {
      return noStoreJson({error: error.message}, error.status);
    }
    console.error('Account-sync request failed.', {path: url.pathname, error});
    return noStoreJson({error: 'Account sync is unavailable.'}, 503);
  }
}
