/**
 * Account sync of small per-key records for the web and mobile viewers: recipe choices and
 * viewer settings.
 *
 * The server keeps one value per key and the last write to reach it wins. This engine keeps an
 * account-scoped mirror of every record, an outbox of local changes, and for settings the value
 * last agreed with the account, so a setting changed while offline (or signed out) is noticed by
 * comparing the stored value with that baseline.
 *
 * Recipe choices are only mirrored here. Resolving one to a recipe of the open publication needs the
 * pack's data, so the graph applies them (see `recipeChoiceSync.ts`) and reports which revision of
 * each it has applied.
 *
 * The file has no React or React Native imports so it runs under `node --test`.
 */

import {packNameKey} from '../data/packName.ts';

export const RECORD_SYNC_STORAGE_VERSION = 2;
const MAX_PUSH_CHANGES = 40;
const PUSH_DEBOUNCE_MS = 1500;
const RETRY_DELAYS_MS = [15_000, 60_000, 300_000] as const;
const MAX_APPLIED_SCOPES = 12;
const SEPARATOR = '\u001f';

export type RecordSyncSource = 'web' | 'ios' | 'android';

export interface PackIdentity {
  minecraftVersion: string;
  name: string;
}

export type ChoiceValue =
  | {
      kind: 'recipe';
      recipeKey: string;
      allowFluidTransfer?: true;
      ingredientSelections?: Record<string, string>;
    }
  | {kind: 'mob'; mobId: string}
  | {kind: 'block'; blockKey: string};

export interface AccountChoice {
  itemKey: string;
  value: ChoiceValue | null;
  revision: number;
  /** Written by this device, so there is nothing to apply. */
  mine: boolean;
}

/** Reads and writes the allowlisted settings on this device. */
export interface SettingsAdapter {
  /** Every allowlisted setting name currently stored on this device. */
  storedKeys(): string[];
  /** Whether a setting name may be synced at all. */
  allows(key: string): boolean;
  read(key: string): string | null;
  /** Apply a value from the account; false when this device rejects it. */
  write(key: string, value: string | null): boolean;
}

export interface RecordSyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface RecordSyncEngineOptions {
  userId: string;
  source: RecordSyncSource;
  storage: RecordSyncStorage | null;
  settings: SettingsAdapter | null;
  request(path: string, init?: RequestInit): Promise<Response>;
  /** Called after the mirror changes; `settings` lists names applied to this device. */
  onRemote(change: {choices: boolean; settings: string[]}): void;
  onStatus?(): void;
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export type RecordSyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

interface MirroredRecord {
  revision: number;
  /** JSON of a choice value, the raw string of a setting, or null once deleted. */
  value: string | null;
  mine?: true;
}

interface PendingRecord {
  value: string | null;
}

interface StoredState {
  version: typeof RECORD_SYNC_STORAGE_VERSION;
  cursor: number;
  /** Record ID -> the account's value. */
  records: Record<string, MirroredRecord>;
  pending: Record<string, PendingRecord>;
  /** Setting name -> the value last agreed with the account on this device. */
  baselines: Record<string, string | null>;
  /** Publication scope -> item key -> choice revision the graph has applied. */
  applied: Record<string, {touched: number; items: Record<string, number>}>;
}

function emptyState(): StoredState {
  return {
    version: RECORD_SYNC_STORAGE_VERSION,
    cursor: 0,
    records: {},
    pending: {},
    baselines: {},
    applied: {},
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function recordSyncStorageKey(userId: string): string {
  return `recordSync:v${RECORD_SYNC_STORAGE_VERSION}:${userId}`;
}

function choiceId(pack: PackIdentity, itemKey: string): string {
  return ['c', pack.minecraftVersion, packNameKey(pack.name), itemKey].join(SEPARATOR);
}

function settingId(key: string): string {
  return `s${SEPARATOR}${key}`;
}

function packPrefix(pack: PackIdentity): string {
  return ['c', pack.minecraftVersion, packNameKey(pack.name), ''].join(SEPARATOR);
}

function canonicalChoice(value: ChoiceValue): string {
  if (value.kind === 'recipe') {
    const normalized: Record<string, unknown> = {kind: 'recipe', recipeKey: value.recipeKey};
    if (value.allowFluidTransfer) normalized.allowFluidTransfer = true;
    if (value.ingredientSelections && Object.keys(value.ingredientSelections).length > 0) {
      const selections = value.ingredientSelections;
      normalized.ingredientSelections = Object.fromEntries(
        Object.keys(selections).sort().map(key => [key, selections[key]]),
      );
    }
    return JSON.stringify(normalized);
  }
  return value.kind === 'mob'
    ? JSON.stringify({kind: 'mob', mobId: value.mobId})
    : JSON.stringify({kind: 'block', blockKey: value.blockKey});
}

export function parseChoiceValue(value: unknown): ChoiceValue | null {
  if (!isRecord(value)) return null;
  if (value.kind === 'recipe' && typeof value.recipeKey === 'string' && value.recipeKey.length > 0) {
    const choice: ChoiceValue = {kind: 'recipe', recipeKey: value.recipeKey};
    if (value.allowFluidTransfer === true) choice.allowFluidTransfer = true;
    if (
      isRecord(value.ingredientSelections) &&
      Object.values(value.ingredientSelections).every(selected => typeof selected === 'string')
    ) {
      choice.ingredientSelections = value.ingredientSelections as Record<string, string>;
    }
    return choice;
  }
  if (value.kind === 'mob' && typeof value.mobId === 'string' && value.mobId.length > 0) {
    return {kind: 'mob', mobId: value.mobId};
  }
  if (value.kind === 'block' && typeof value.blockKey === 'string' && value.blockKey.length > 0) {
    return {kind: 'block', blockKey: value.blockKey};
  }
  return null;
}

class RecordRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class RecordSyncEngine {
  private readonly options: RecordSyncEngineOptions;
  private readonly storageKey: string;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, delayMs: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private stored: StoredState;
  private status: RecordSyncStatus = 'idle';
  private message: string | null = null;
  private atLimit = false;
  private running: Promise<void> | null = null;
  private rerun = false;
  private timer: unknown = null;
  private retryIndex = 0;
  private disposed = false;
  /** Setting names reported as changed here that the device cannot enumerate on its own. */
  private readonly reportedSettings = new Set<string>();

  constructor(options: RecordSyncEngineOptions) {
    this.options = options;
    this.storageKey = recordSyncStorageKey(options.userId);
    this.now = options.now ?? Date.now;
    this.setTimer = options.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearTimer =
      options.clearTimer ?? (handle => clearTimeout(handle as ReturnType<typeof setTimeout>));
    this.stored = this.load();
  }

  private load(): StoredState {
    try {
      const raw = this.options.storage?.getItem(this.storageKey);
      if (!raw) return emptyState();
      const parsed = JSON.parse(raw) as Partial<StoredState>;
      if (
        !isRecord(parsed) ||
        parsed.version !== RECORD_SYNC_STORAGE_VERSION ||
        typeof parsed.cursor !== 'number' ||
        !isRecord(parsed.records) ||
        !isRecord(parsed.pending) ||
        !isRecord(parsed.baselines) ||
        !isRecord(parsed.applied)
      ) {
        throw new Error('Stored record sync state does not satisfy the versioned contract.');
      }
      return parsed as StoredState;
    } catch (error) {
      // Starting over is safe: the account keeps every accepted record. Settings then compare
      // against the account again, and the account's value wins where both have one.
      console.error('Saved record sync state could not be loaded; starting from the account copy.', error);
      return emptyState();
    }
  }

  private save(): void {
    try {
      this.options.storage?.setItem(this.storageKey, JSON.stringify(this.stored));
    } catch (error) {
      console.error('Record sync state could not be saved on this device.', error);
    }
  }

  getStatus(): {status: RecordSyncStatus; message: string | null; pendingCount: number; atLimit: boolean} {
    return {
      status: this.status,
      message: this.message,
      pendingCount: Object.keys(this.stored.pending).length,
      atLimit: this.atLimit,
    };
  }

  // ------------------------------------------------------------------ recipe choices

  /** The account's choices for one pack, including deletions. */
  choicesForPack(pack: PackIdentity): AccountChoice[] {
    const prefix = packPrefix(pack);
    const choices: AccountChoice[] = [];
    for (const [id, record] of Object.entries(this.stored.records)) {
      if (!id.startsWith(prefix)) continue;
      const pending = this.stored.pending[id];
      // A local change still on its way to the account is what this device should keep showing.
      if (pending) continue;
      let value: ChoiceValue | null = null;
      if (record.value !== null) {
        try {
          value = parseChoiceValue(JSON.parse(record.value));
        } catch {
          value = null;
        }
        if (!value) continue;
      }
      choices.push({
        itemKey: id.slice(prefix.length),
        value,
        revision: record.revision,
        mine: record.mine === true,
      });
    }
    return choices;
  }

  /** Whether the account (or this device's outbox) already has a choice for the item. */
  hasChoice(pack: PackIdentity, itemKey: string): boolean {
    const id = choiceId(pack, itemKey);
    return id in this.stored.pending || id in this.stored.records;
  }

  /** Record a choice made on this device; null clears it. */
  noteChoice(pack: PackIdentity, itemKey: string, value: ChoiceValue | null): void {
    const id = choiceId(pack, itemKey);
    const serialized = value === null ? null : canonicalChoice(value);
    const pending = this.stored.pending[id];
    const current = pending ? pending.value : this.stored.records[id]?.value ?? null;
    if (current === serialized && (pending || id in this.stored.records || value === null)) return;
    this.stored.pending[id] = {value: serialized};
    this.save();
    this.schedule(PUSH_DEBOUNCE_MS);
  }

  appliedRevision(scope: string, itemKey: string): number {
    return this.stored.applied[scope]?.items[itemKey] ?? 0;
  }

  /** Whether this publication has been reconciled with the account before. */
  scopeKnown(scope: string): boolean {
    return scope in this.stored.applied;
  }

  markApplied(scope: string, revisions: ReadonlyArray<readonly [string, number]>): void {
    const entry = this.stored.applied[scope] ?? {touched: 0, items: {}};
    for (const [itemKey, revision] of revisions) entry.items[itemKey] = revision;
    entry.touched = this.now();
    this.stored.applied[scope] = entry;
    const scopes = Object.entries(this.stored.applied);
    if (scopes.length > MAX_APPLIED_SCOPES) {
      scopes
        .sort((left, right) => left[1].touched - right[1].touched)
        .slice(0, scopes.length - MAX_APPLIED_SCOPES)
        .forEach(([key]) => delete this.stored.applied[key]);
    }
    this.save();
  }

  // ------------------------------------------------------------------ settings

  /** A setting changed on this device; sync it soon. */
  noteSettingChanged(key: string): void {
    const settings = this.options.settings;
    if (!settings || !settings.allows(key)) return;
    this.reportedSettings.add(key);
    this.schedule(PUSH_DEBOUNCE_MS);
  }

  /** Queue every allowlisted setting whose stored value differs from the last agreed one. */
  private collectSettings(): void {
    const settings = this.options.settings;
    if (!settings) return;
    const names = new Set<string>(settings.storedKeys());
    for (const key of Object.keys(this.stored.baselines)) names.add(key);
    for (const key of this.reportedSettings) names.add(key);
    this.reportedSettings.clear();
    let changed = false;
    for (const key of names) {
      if (!settings.allows(key)) continue;
      const id = settingId(key);
      const local = settings.read(key);
      if (!(key in this.stored.baselines)) {
        // First sight of this setting on this account: the account's value wins where it has
        // one, so a new device takes on the settings already chosen elsewhere.
        const account = this.stored.records[id];
        if (account) continue;
        if (local === null) continue;
      } else if (this.stored.baselines[key] === local) {
        continue;
      }
      if (this.stored.pending[id]?.value === local) continue;
      this.stored.pending[id] = {value: local};
      changed = true;
    }
    if (changed) this.save();
  }

  // ------------------------------------------------------------------ syncing

  private schedule(delayMs: number): void {
    if (this.disposed) return;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.sync();
    }, delayMs);
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer !== null) this.clearTimer(this.timer);
    this.timer = null;
  }

  sync(): Promise<void> {
    if (this.disposed) return Promise.resolve();
    if (this.running) {
      this.rerun = true;
      return this.running;
    }
    if (this.timer !== null) {
      this.clearTimer(this.timer);
      this.timer = null;
    }
    this.running = this.runSync().finally(() => {
      this.running = null;
      if (this.rerun && !this.disposed) {
        this.rerun = false;
        void this.sync();
      }
    });
    return this.running;
  }

  private statusChanged(): void {
    if (!this.disposed) this.options.onStatus?.();
  }

  private async runSync(): Promise<void> {
    this.status = 'syncing';
    this.statusChanged();
    try {
      // Pull first: a device seeing a setting for the first time takes the account's value, which
      // it can only know after reading the account.
      const remote = await this.pull();
      this.collectSettings();
      await this.push();
      if (this.disposed) return;
      this.status = 'idle';
      this.message = this.atLimit
        ? 'Your account holds the most recipe choices and settings it can. Clear some choices to save new ones.'
        : null;
      this.retryIndex = 0;
      if (remote.choices || remote.settings.length > 0) this.options.onRemote(remote);
    } catch (error) {
      if (this.disposed) return;
      const refused = error instanceof RecordRequestError;
      this.status = refused ? 'error' : 'offline';
      // Tree sync uses the same sign-in or code and already says when it was refused.
      this.message = refused && error.status !== 401 ? error.message : null;
      console.warn('Recipe choice and settings sync did not complete.', error);
      if (Object.keys(this.stored.pending).length > 0 && !(refused && error.status === 401)) {
        const delay = RETRY_DELAYS_MS[Math.min(this.retryIndex, RETRY_DELAYS_MS.length - 1)];
        this.retryIndex += 1;
        this.schedule(delay);
      }
    } finally {
      this.statusChanged();
    }
  }

  private async readJson(response: Response): Promise<unknown> {
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const message = isRecord(body) && typeof body.error === 'string'
        ? body.error
        : 'Account sync is unavailable.';
      throw new RecordRequestError(message, response.status);
    }
    return body;
  }

  private changeFor(id: string, pending: PendingRecord): Record<string, unknown> {
    const parts = id.split(SEPARATOR);
    if (parts[0] === 's') {
      return {kind: 'setting', key: parts.slice(1).join(SEPARATOR), value: pending.value};
    }
    return {
      kind: 'choice',
      pack: {minecraftVersion: parts[1], name: parts[2]},
      itemKey: parts.slice(3).join(SEPARATOR),
      value: pending.value === null ? null : (JSON.parse(pending.value) as unknown),
    };
  }

  private async push(): Promise<void> {
    let limited = false;
    const refused = new Set<string>();
    for (;;) {
      const batch = Object.entries(this.stored.pending)
        .filter(([id]) => !refused.has(id))
        .slice(0, MAX_PUSH_CHANGES);
      if (batch.length === 0) break;
      const body = (await this.readJson(
        await this.options.request('/api/sync/records', {
          method: 'POST',
          headers: {'Content-Type': 'application/json', Accept: 'application/json'},
          body: JSON.stringify({
            source: this.options.source,
            changes: batch.map(([id, pending]) => this.changeFor(id, pending)),
          }),
        }),
      )) as unknown;
      if (!isRecord(body) || !Array.isArray(body.results) || body.results.length !== batch.length) {
        throw new Error('The account returned an invalid record result.');
      }
      batch.forEach(([id, sent], index) => {
        const result = (body.results as unknown[])[index];
        if (!isRecord(result)) throw new Error('The account returned an invalid record result.');
        if (result.status === 'limit') {
          limited = true;
          refused.add(id);
          return;
        }
        if (result.status !== 'saved' || typeof result.revision !== 'number') {
          throw new Error('The account returned an invalid record result.');
        }
        const current = this.stored.pending[id];
        this.stored.records[id] = {revision: result.revision, value: sent.value, mine: true};
        if (id.startsWith(`s${SEPARATOR}`)) {
          this.stored.baselines[id.slice(2)] = sent.value;
        }
        // An edit made while this request was in flight is still waiting to be sent.
        if (current && current.value === sent.value) delete this.stored.pending[id];
      });
      this.save();
    }
    this.atLimit = limited;
  }

  private async pull(): Promise<{choices: boolean; settings: string[]}> {
    const settingsApplied: string[] = [];
    let choicesChanged = false;
    for (let page = 0; page < 100; page += 1) {
      const body = (await this.readJson(
        await this.options.request(`/api/sync/records?since=${this.stored.cursor}`, {
          headers: {Accept: 'application/json'},
          cache: 'no-store',
        }),
      )) as unknown;
      if (
        !isRecord(body) ||
        typeof body.cursor !== 'number' ||
        typeof body.more !== 'boolean' ||
        !Array.isArray(body.records)
      ) {
        throw new Error('The account returned an invalid record page.');
      }
      for (const entry of body.records) {
        if (!isRecord(entry) || typeof entry.revision !== 'number') continue;
        let id: string;
        let value: string | null;
        if (entry.kind === 'choice' && isRecord(entry.pack) && typeof entry.itemKey === 'string') {
          const pack = entry.pack;
          if (typeof pack.minecraftVersion !== 'string' || typeof pack.name !== 'string') continue;
          id = choiceId({minecraftVersion: pack.minecraftVersion, name: pack.name}, entry.itemKey);
          const parsed = entry.deleted === true ? null : parseChoiceValue(entry.value);
          if (entry.deleted !== true && !parsed) continue;
          value = parsed === null ? null : canonicalChoice(parsed);
        } else if (entry.kind === 'setting' && typeof entry.key === 'string') {
          id = settingId(entry.key);
          value = entry.deleted === true || typeof entry.value !== 'string' ? null : entry.value;
        } else {
          continue;
        }
        const known = this.stored.records[id];
        if (known && known.revision >= entry.revision) continue;
        this.stored.records[id] = {revision: entry.revision, value};
        if (this.stored.pending[id]) continue;
        if (entry.kind === 'choice') {
          choicesChanged = true;
          continue;
        }
        const key = entry.key as string;
        const settings = this.options.settings;
        if (!settings || !settings.allows(key)) continue;
        const local = settings.read(key);
        // Changed here since it last matched the account: this device's newer value is sent next.
        if (key in this.stored.baselines && local !== this.stored.baselines[key]) continue;
        if (local !== value) {
          if (!settings.write(key, value)) continue;
          settingsApplied.push(key);
        }
        this.stored.baselines[key] = value;
      }
      this.stored.cursor = Math.max(this.stored.cursor, body.cursor);
      this.save();
      if (!body.more) break;
    }
    return {choices: choicesChanged, settings: settingsApplied};
  }
}
