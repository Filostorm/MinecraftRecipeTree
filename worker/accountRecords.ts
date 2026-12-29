import {packNameKey} from '../src/data/packName.ts';
import {type D1Database, noStoreJson} from './datasetRuntime.ts';

/**
 * Small per-key account records: recipe choices and viewer settings.
 *
 * Unlike trees these are single values, so the last write to reach the server wins; there is no
 * base revision and no conflict. Every write takes the next account revision (shared with trees),
 * and a client pulls everything after its cursor. A deletion leaves a tombstone so an offline
 * device learns of it.
 *
 * A recipe choice belongs to a pack (Minecraft version and pack name, as trees do) and an item; its
 * value names the recipe by its stable cross-platform `recipeKey`, never by a publication's index,
 * so the choice survives a new publication and reaches the Minecraft mods. Settings are opaque
 * strings under an allowlisted name pattern, read only by the web and mobile viewers.
 */

export type RecordKind = 'choice' | 'setting';

export const MAX_SYNC_RECORD_CHANGES = 40;
export const MAX_SYNC_RECORDS_PER_ACCOUNT = 20_000;
export const MAX_SETTING_VALUE_LENGTH = 16_384;
// One revision bump, one existence read, one count and one write per change stay well inside the
// 50 queries a free-tier Worker invocation may run.
const MAX_RECORDS_BODY_BYTES = 1_048_576;
const PULL_PAGE_RECORDS = 500;
const TOMBSTONE_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const KEY_SEPARATOR = '\u001f';
const UNSAFE_TEXT_PATTERN = /[\u0000-\u001f\u007f-\u009f؜​-‏‪-‮⁠-⁩﻿]/u;
const MINECRAFT_VERSION_PATTERN = /^[0-9A-Za-z][0-9A-Za-z._+-]{0,39}$/u;
const SETTING_KEY_PATTERN = /^[A-Za-z][A-Za-z0-9:._-]{0,119}$/u;

export class RecordRequestRefused extends Error {
  readonly status: number;

  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface RecordCaller {
  userId: string;
  via: 'session' | 'device';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function boundedText(value: unknown, maximum: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maximum &&
    value.trim() === value &&
    !UNSAFE_TEXT_PATTERN.test(value)
  );
}

function boundedKey(value: unknown, maximum: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maximum &&
    !UNSAFE_TEXT_PATTERN.test(value)
  );
}

/** The stable form of a chosen source; the same shape as a portable tree selection's source. */
export function normalizeChoiceValue(value: unknown): Record<string, unknown> {
  if (!isRecord(value)) throw new RecordRequestRefused('A recipe choice must be an object.');
  if (value.kind === 'recipe') {
    if (!boundedKey(value.recipeKey, 1024)) {
      throw new RecordRequestRefused('A recipe choice needs a recipe key.');
    }
    const normalized: Record<string, unknown> = {kind: 'recipe', recipeKey: value.recipeKey};
    if (value.allowFluidTransfer !== undefined) {
      if (value.allowFluidTransfer !== true) {
        throw new RecordRequestRefused('allowFluidTransfer may only be true.');
      }
      normalized.allowFluidTransfer = true;
    }
    if (value.ingredientSelections !== undefined) {
      const selections = value.ingredientSelections;
      if (
        !isRecord(selections) ||
        Object.keys(selections).length > 256 ||
        Object.entries(selections).some(
          ([slot, selected]) => !boundedKey(slot, 512) || !boundedKey(selected, 512),
        )
      ) {
        throw new RecordRequestRefused('A recipe choice has invalid ingredient selections.');
      }
      normalized.ingredientSelections = Object.fromEntries(
        Object.keys(selections).sort().map(slot => [slot, selections[slot]]),
      );
    }
    const extra = Object.keys(value).filter(
      key => !['kind', 'recipeKey', 'allowFluidTransfer', 'ingredientSelections'].includes(key),
    );
    if (extra.length > 0) throw new RecordRequestRefused('A recipe choice has unknown fields.');
    return normalized;
  }
  if (value.kind === 'mob') {
    if (!boundedKey(value.mobId, 512) || Object.keys(value).length !== 2) {
      throw new RecordRequestRefused('A mob-drop choice needs only a mob ID.');
    }
    return {kind: 'mob', mobId: value.mobId};
  }
  if (value.kind === 'block') {
    if (!boundedKey(value.blockKey, 512) || Object.keys(value).length !== 2) {
      throw new RecordRequestRefused('A block-drop choice needs only a block key.');
    }
    return {kind: 'block', blockKey: value.blockKey};
  }
  throw new RecordRequestRefused('Unknown recipe choice kind.');
}

interface RecordChange {
  kind: RecordKind;
  key: string;
  value: string | null;
}

function parseChange(value: unknown, index: number, caller: RecordCaller): RecordChange {
  if (!isRecord(value)) throw new RecordRequestRefused(`Change ${index} is invalid.`);
  if (value.kind === 'choice') {
    const pack = value.pack;
    if (
      !isRecord(pack) ||
      typeof pack.minecraftVersion !== 'string' ||
      !MINECRAFT_VERSION_PATTERN.test(pack.minecraftVersion) ||
      !boundedText(pack.name, 160) ||
      !boundedKey(value.itemKey, 512) ||
      value.itemKey.includes(KEY_SEPARATOR)
    ) {
      throw new RecordRequestRefused(`Change ${index} needs a pack and an item.`);
    }
    return {
      kind: 'choice',
      // The website and the mods may spell one pack differently; they must share one record.
      key: [pack.minecraftVersion, packNameKey(pack.name), value.itemKey].join(KEY_SEPARATOR),
      value: value.value === null ? null : JSON.stringify(normalizeChoiceValue(value.value)),
    };
  }
  if (value.kind === 'setting') {
    if (caller.via !== 'session') {
      throw new RecordRequestRefused('A linked Minecraft install can only sync recipe choices.', 403);
    }
    if (typeof value.key !== 'string' || !SETTING_KEY_PATTERN.test(value.key)) {
      throw new RecordRequestRefused(`Change ${index} has an invalid setting name.`);
    }
    if (
      value.value !== null &&
      (typeof value.value !== 'string' || value.value.length > MAX_SETTING_VALUE_LENGTH)
    ) {
      throw new RecordRequestRefused(`Change ${index} has an invalid setting value.`);
    }
    return {kind: 'setting', key: value.key, value: value.value};
  }
  throw new RecordRequestRefused(`Change ${index} has an unknown kind.`);
}

interface RecordRow {
  kind: RecordKind;
  record_key: string;
  revision: number;
  deleted: number;
  value: string | null;
  source: string;
  updated_at: number;
}

function recordResponse(row: RecordRow) {
  const deleted = row.deleted === 1 || row.value === null;
  const common = {
    kind: row.kind,
    revision: row.revision,
    deleted,
    source: row.source,
    updatedAt: row.updated_at,
  };
  if (row.kind === 'choice') {
    const [minecraftVersion, name, ...item] = row.record_key.split(KEY_SEPARATOR);
    return {
      ...common,
      pack: {minecraftVersion, name},
      itemKey: item.join(KEY_SEPARATOR),
      value: deleted ? null : (JSON.parse(row.value as string) as unknown),
    };
  }
  return {...common, key: row.record_key, value: deleted ? null : row.value};
}

export async function pullRecords(
  caller: RecordCaller,
  db: D1Database,
  url: URL,
): Promise<Response> {
  const sinceText = url.searchParams.get('since') ?? '0';
  if (
    !/^(?:0|[1-9]\d{0,15})$/u.test(sinceText) ||
    url.searchParams.size !== (url.searchParams.has('since') ? 1 : 0)
  ) {
    return noStoreJson({error: 'Invalid sync cursor.'}, 400);
  }
  const since = Number(sinceText);
  // A Minecraft install has no use for viewer settings, so its token never reads them.
  const kindFilter = caller.via === 'device' ? `AND kind = 'choice'` : '';
  const rows = await db
    .prepare(
      `SELECT kind, record_key, revision, deleted, value, source, updated_at FROM account_records
       WHERE user_id = ? AND revision > ? ${kindFilter} ORDER BY revision LIMIT ?`,
    )
    .bind(caller.userId, since, PULL_PAGE_RECORDS + 1)
    .all<RecordRow>();
  if (!rows.success) throw new Error('Synced account records could not be read.');
  const page = (rows.results ?? []).slice(0, PULL_PAGE_RECORDS);
  return noStoreJson({
    cursor: page.length > 0 ? page[page.length - 1].revision : since,
    more: (rows.results ?? []).length > page.length,
    records: page.map(recordResponse),
  });
}

export async function pushRecords(
  body: unknown,
  caller: RecordCaller,
  source: string,
  db: D1Database,
): Promise<Response> {
  if (!isRecord(body) || !Array.isArray(body.changes)) {
    throw new RecordRequestRefused('Expected a list of record changes.');
  }
  if (body.changes.length < 1 || body.changes.length > MAX_SYNC_RECORD_CHANGES) {
    throw new RecordRequestRefused(`Send between 1 and ${MAX_SYNC_RECORD_CHANGES} record changes.`);
  }
  const parsed = body.changes.map((change, index) => parseChange(change, index, caller));
  // Within one request a later change to the same record replaces the earlier one.
  const latest = new Map<string, RecordChange>();
  for (const change of parsed) latest.set(`${change.kind}\n${change.key}`, change);
  const changes = [...latest.values()];

  const live = new Set<string>();
  const existing = await db
    .prepare(
      `SELECT kind, record_key FROM account_records
       WHERE user_id = ? AND deleted = 0 AND (${changes.map(() => '(kind = ? AND record_key = ?)').join(' OR ')})`,
    )
    .bind(caller.userId, ...changes.flatMap(change => [change.kind, change.key]))
    .all<{kind: string; record_key: string}>();
  if (!existing.success) throw new Error('Existing account records could not be read.');
  for (const row of existing.results ?? []) live.add(`${row.kind}\n${row.record_key}`);
  const counted = await db
    .prepare('SELECT COUNT(*) AS count FROM account_records WHERE user_id = ? AND deleted = 0')
    .bind(caller.userId)
    .first<{count: number}>();
  let liveCount = counted?.count ?? 0;

  const accepted: RecordChange[] = [];
  const outcome = new Map<string, 'saved' | 'limit'>();
  for (const change of changes) {
    const id = `${change.kind}\n${change.key}`;
    if (change.value !== null && !live.has(id)) {
      if (liveCount >= MAX_SYNC_RECORDS_PER_ACCOUNT) {
        outcome.set(id, 'limit');
        continue;
      }
      liveCount += 1;
    } else if (change.value === null && live.has(id)) {
      liveCount -= 1;
    }
    accepted.push(change);
    outcome.set(id, 'saved');
  }

  const revisions = new Map<string, number>();
  if (accepted.length > 0) {
    const now = Date.now();
    // Reserve one revision per accepted change in the same transaction as the writes, so the
    // records become visible in exactly the order their revisions were assigned.
    const statements = [
      db
        .prepare(
          `INSERT INTO account_sync_state (user_id, revision) VALUES (?, ?)
           ON CONFLICT (user_id) DO UPDATE SET revision = revision + ?
           RETURNING revision`,
        )
        .bind(caller.userId, accepted.length, accepted.length),
      ...accepted.map((change, offset) =>
        db
          .prepare(
            `INSERT INTO account_records
               (user_id, kind, record_key, revision, deleted, value, source, updated_at)
             SELECT ?, ?, ?, state.revision - ?, ?, ?, ?, ?
             FROM account_sync_state state WHERE state.user_id = ?
             ON CONFLICT (user_id, kind, record_key) DO UPDATE SET
               revision = excluded.revision, deleted = excluded.deleted, value = excluded.value,
               source = excluded.source, updated_at = excluded.updated_at`,
          )
          .bind(
            caller.userId,
            change.kind,
            change.key,
            accepted.length - 1 - offset,
            change.value === null ? 1 : 0,
            change.value,
            source,
            now,
            caller.userId,
          ),
      ),
    ];
    const results = await db.batch(statements);
    if (results.some(result => !result.success)) {
      throw new Error('Account records could not be saved.');
    }
    const last = (results[0].results?.[0] as {revision?: unknown} | undefined)?.revision;
    if (typeof last !== 'number' || !Number.isSafeInteger(last)) {
      throw new Error('D1 did not return the saved sync revision.');
    }
    accepted.forEach((change, offset) => {
      revisions.set(`${change.kind}\n${change.key}`, last - (accepted.length - 1 - offset));
    });
    if (accepted.some(change => change.value === null)) {
      const pruned = await db
        .prepare('DELETE FROM account_records WHERE user_id = ? AND deleted = 1 AND updated_at < ?')
        .bind(caller.userId, now - TOMBSTONE_RETENTION_MS)
        .run();
      if (!pruned.success) console.warn('Expired account-record tombstones could not be pruned.');
    }
  }

  return noStoreJson({
    results: parsed.map(change => {
      const id = `${change.kind}\n${change.key}`;
      const status = outcome.get(id) ?? 'saved';
      return status === 'saved'
        ? {status, revision: revisions.get(id)}
        : {status};
    }),
  });
}

export {MAX_RECORDS_BODY_BYTES};
