/**
 * Account tree sync for the web and mobile viewers.
 *
 * The account holds portable `.mrtree.json` documents keyed by a stable tree ID. This engine keeps
 * a small account-scoped local record: which trees exist, which server revision of each this
 * device last applied, and an outbox of local edits that have not been accepted yet. It never
 * stores other devices' documents; those are fetched when a tree is opened.
 *
 * The file has no React or React Native imports so it runs under `node --test`.
 */

export const TREE_SYNC_STORAGE_VERSION = 1;
/** What the account and the Minecraft mods accept for one tree; the server enforces the same. */
const MAX_TREE_SELECTIONS = 2048;
const MAX_TREE_BYTES = 1_048_576;
const MAX_PUSH_CHANGES = 8;
const MAX_PUSH_BYTES = 3_500_000;
const MAX_ALIASES = 300;
const PUSH_DEBOUNCE_MS = 1500;
const RETRY_DELAYS_MS = [15_000, 60_000, 300_000] as const;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

export type TreeSyncSource = 'web' | 'ios' | 'android';

export interface SyncedTreeSummary {
  id: string;
  revision: number;
  source: string;
  updatedAt: number;
  minecraftVersion: string;
  packName: string | null;
  rootKey: string;
  /** The Minecraft world the tree was made in, when known. */
  worldName?: string | null;
  /** The world the tree syncs with; absent for an account's own trees. Set by the hub. */
  worldId?: string;
  /** Changed in a world that is not in use here, so it must not open by itself. */
  background?: true;
}

export type TreeSyncStatus = 'idle' | 'syncing' | 'offline' | 'error' | 'signed-out';

export interface TreeSyncState {
  status: TreeSyncStatus;
  /** Shown to the user; null when there is nothing to report. */
  message: string | null;
  /** The account is at its tree limit and at least one new tree could not be saved. */
  atLimit: boolean;
  pendingCount: number;
  lastSyncedAt: number | null;
  /** Trees on the account, newest change first. */
  trees: SyncedTreeSummary[];
  /** Roots whose simultaneous edits were kept as two trees since the last acknowledgement. */
  keptBoth: string[];
}

interface LocalTree {
  /** Server revision this device last pushed or applied. */
  revision: number;
  /** Fingerprint of this device's own serialization of the tree at that revision. */
  baseline: string | null;
}

type PendingChange =
  | {kind: 'save'; document: unknown; fingerprint: string}
  | {kind: 'delete'};

interface StoredState {
  version: typeof TREE_SYNC_STORAGE_VERSION;
  cursor: number;
  /** Everything at or below this revision has already been offered to the app for opening. */
  offered: number;
  summaries: Record<string, SyncedTreeSummary>;
  local: Record<string, LocalTree>;
  /** Local build ID -> account tree ID, for legacy build IDs and for kept-both copies. */
  aliases: Record<string, string>;
  pending: Record<string, PendingChange>;
}

export interface TreeSyncStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface TreeSyncEngineOptions {
  userId: string;
  source: TreeSyncSource;
  storage: TreeSyncStorage | null;
  /** Sends an authenticated request to the Recipe Tree API. */
  request(path: string, init?: RequestInit): Promise<Response>;
  newId(): string;
  onChange(): void;
  /** What to say when the credential is refused, or no more trees fit. Defaults suit an account. */
  words?: {refused: string; full: string};
  now?: () => number;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isSyncTreeId(value: string): boolean {
  return UUID_PATTERN.test(value);
}

/** cyrb53: a fast 53-bit string hash. Used only to notice that a tree changed, never for trust. */
function hash53(value: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}:${value.length.toString(36)}`;
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(key => [key, canonical(value[key])]),
  );
}

/**
 * Identify what a tree *is*, ignoring what changes every time the same tree is written out again:
 * the timestamp, the publication it was resolved against, and per-publication recipe indexes.
 * Two serializations with the same fingerprint must never cause an upload.
 */
/** How often a visible screen looks for changes made in Minecraft or on another device. */
export const LIVE_POLL_MS = 10_000;
/** Slower checks while the connection fails, or once nothing has changed for a while. */
export const IDLE_POLL_MS = 60_000;
const IDLE_AFTER_MS = 10 * 60_000;

export function livePollDelay(status: TreeSyncStatus, quietForMs: number): number {
  if (status === 'offline' || status === 'error') return IDLE_POLL_MS;
  return quietForMs >= IDLE_AFTER_MS ? IDLE_POLL_MS : LIVE_POLL_MS;
}

export function portableTreeFingerprint(document: unknown): string {
  if (!isRecord(document) || !Array.isArray(document.selections)) {
    throw new Error('Only a portable recipe tree can be fingerprinted.');
  }
  const selections = document.selections
    .map(selection => {
      if (!isRecord(selection)) return selection;
      const source = isRecord(selection.source)
        ? Object.fromEntries(Object.entries(selection.source).filter(([key]) => key !== 'ref'))
        : selection.source;
      return canonical({...selection, source});
    })
    .map(selection => JSON.stringify(selection))
    .sort();
  return hash53(
    JSON.stringify({
      rootKey: document.rootKey,
      direction: document.direction,
      productionPlan: canonical(document.productionPlan ?? null),
      selections,
    }),
  );
}

function summaryFromDocument(
  id: string,
  revision: number,
  source: string,
  updatedAt: number,
  document: unknown,
): SyncedTreeSummary | null {
  if (!isRecord(document) || !isRecord(document.pack)) return null;
  const {minecraftVersion, name} = document.pack;
  if (typeof minecraftVersion !== 'string' || typeof document.rootKey !== 'string') return null;
  return {
    id,
    revision,
    source,
    updatedAt,
    minecraftVersion,
    packName: typeof name === 'string' ? name : null,
    rootKey: document.rootKey,
  };
}

function requireSummary(value: unknown): (SyncedTreeSummary & {deleted: boolean}) | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    !isSyncTreeId(value.id) ||
    typeof value.revision !== 'number' ||
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    typeof value.deleted !== 'boolean' ||
    typeof value.source !== 'string' ||
    typeof value.updatedAt !== 'number' ||
    typeof value.minecraftVersion !== 'string' ||
    (value.packName !== null && typeof value.packName !== 'string') ||
    typeof value.rootKey !== 'string'
  ) {
    return null;
  }
  return {
    id: value.id,
    revision: value.revision,
    deleted: value.deleted,
    source: value.source,
    updatedAt: value.updatedAt,
    minecraftVersion: value.minecraftVersion,
    packName: value.packName,
    rootKey: value.rootKey,
    worldName: typeof value.worldName === 'string' ? value.worldName : null,
  };
}

function emptyState(): StoredState {
  return {
    version: TREE_SYNC_STORAGE_VERSION,
    cursor: 0,
    offered: 0,
    summaries: {},
    local: {},
    aliases: {},
    pending: {},
  };
}

export function treeSyncStorageKey(userId: string): string {
  return `treeSync:v${TREE_SYNC_STORAGE_VERSION}:${userId}`;
}

function isTooLargeToSync(change: PendingChange): boolean {
  if (change.kind !== 'save') return false;
  const {document} = change;
  return (
    (isRecord(document) &&
      Array.isArray(document.selections) &&
      document.selections.length > MAX_TREE_SELECTIONS) ||
    new TextEncoder().encode(JSON.stringify(document)).byteLength > MAX_TREE_BYTES
  );
}

class SyncRequestError extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export class TreeSyncEngine {
  private readonly options: TreeSyncEngineOptions;
  private readonly storageKey: string;
  private readonly now: () => number;
  private readonly setTimer: (callback: () => void, delayMs: number) => unknown;
  private readonly clearTimer: (handle: unknown) => void;
  private stored: StoredState;
  private status: TreeSyncStatus = 'idle';
  private message: string | null = null;
  private atLimit = false;
  private hasOversizedTree = false;
  private lastSyncedAt: number | null = null;
  private keptBoth: string[] = [];
  private running: Promise<void> | null = null;
  private rerun = false;
  private timer: unknown = null;
  private retryIndex = 0;
  private disposed = false;
  /** Tree IDs whose next local serialization is the just-applied remote content, not an edit. */
  private readonly awaitingBaseline = new Map<string, number>();
  private snapshot: TreeSyncState | null = null;

  constructor(options: TreeSyncEngineOptions) {
    this.options = options;
    this.storageKey = treeSyncStorageKey(options.userId);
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
        parsed.version !== TREE_SYNC_STORAGE_VERSION ||
        typeof parsed.cursor !== 'number' ||
        typeof parsed.offered !== 'number' ||
        !isRecord(parsed.summaries) ||
        !isRecord(parsed.local) ||
        !isRecord(parsed.aliases) ||
        !isRecord(parsed.pending)
      ) {
        throw new Error('Stored tree sync state does not satisfy the versioned contract.');
      }
      return parsed as StoredState;
    } catch (error) {
      // Starting over is safe: the account still holds every accepted tree, and the only local-only
      // data here is the outbox, which the open trees re-create on their next save.
      console.error('Saved tree sync state could not be loaded; starting from the account copy.', error);
      return emptyState();
    }
  }

  private save(): void {
    try {
      this.options.storage?.setItem(this.storageKey, JSON.stringify(this.stored));
    } catch (error) {
      console.error('Tree sync state could not be saved on this device.', error);
      this.message = 'Sync progress could not be saved on this device.';
    }
  }

  private changed(): void {
    this.snapshot = null;
    if (!this.disposed) this.options.onChange();
  }

  getState(): TreeSyncState {
    if (this.snapshot) return this.snapshot;
    this.snapshot = {
      status: this.status,
      message: this.message,
      atLimit: this.atLimit,
      pendingCount: Object.keys(this.stored.pending).length,
      lastSyncedAt: this.lastSyncedAt,
      trees: Object.values(this.stored.summaries).sort(
        (left, right) => right.revision - left.revision,
      ),
      keptBoth: this.keptBoth,
    };
    return this.snapshot;
  }

  acknowledgeKeptBoth(): void {
    if (this.keptBoth.length === 0) return;
    this.keptBoth = [];
    this.changed();
  }

  /** The account tree a local graph build saves to. */
  treeIdForBuild(buildId: string): string {
    const alias = this.stored.aliases[buildId];
    if (alias) return alias;
    if (isSyncTreeId(buildId)) return buildId;
    const id = this.options.newId();
    this.setAlias(buildId, id);
    this.save();
    return id;
  }

  /**
   * The build ID to open an account tree under. Normally the tree ID itself; a different one only
   * when that ID is already taken locally by a kept-both copy that moved to a new account tree.
   */
  buildIdForTree(treeId: string): string {
    const taken = this.stored.aliases[treeId];
    if (!taken || taken === treeId) return treeId;
    const existing = Object.entries(this.stored.aliases).find(
      ([buildId, target]) => target === treeId && buildId !== treeId,
    );
    if (existing) return existing[0];
    const buildId = this.options.newId();
    this.setAlias(buildId, treeId);
    this.save();
    return buildId;
  }

  private setAlias(buildId: string, treeId: string): void {
    delete this.stored.aliases[buildId];
    this.stored.aliases[buildId] = treeId;
    const keys = Object.keys(this.stored.aliases);
    // Insertion order is age order; the oldest aliases belong to builds closed long ago.
    for (const key of keys.slice(0, Math.max(0, keys.length - MAX_ALIASES))) {
      delete this.stored.aliases[key];
    }
  }

  hasPending(treeId: string): boolean {
    return treeId in this.stored.pending;
  }

  /** Whether this owner has the tree, or is about to be sent it. */
  holdsTree(treeId: string): boolean {
    return (
      treeId in this.stored.summaries ||
      treeId in this.stored.pending ||
      (this.stored.local[treeId]?.revision ?? 0) > 0
    );
  }

  holdsBuild(buildId: string): boolean {
    return this.holdsTree(this.stored.aliases[buildId] ?? buildId);
  }

  /** Whether the next serialization of this build is content that was just loaded from here. */
  expectsBuild(buildId: string): boolean {
    return this.awaitingBaseline.has(this.stored.aliases[buildId] ?? buildId);
  }

  appliedRevision(treeId: string): number {
    return this.stored.local[treeId]?.revision ?? 0;
  }

  /**
   * Record the current local content of a tree. Uploads only when it differs from what this
   * device last pushed or applied, so re-serializing a tree that came from another device (which
   * can legitimately drop parts this viewer cannot represent) never overwrites the original.
   */
  noteLocal(buildId: string, document: unknown): void {
    if (!isRecord(document) || !Array.isArray(document.selections)) return;
    const treeId = this.treeIdForBuild(buildId);
    const fingerprint = portableTreeFingerprint(document);
    const appliedRevision = this.awaitingBaseline.get(treeId);
    if (appliedRevision !== undefined) {
      this.awaitingBaseline.delete(treeId);
      this.stored.local[treeId] = {revision: appliedRevision, baseline: fingerprint};
      delete this.stored.pending[treeId];
      this.save();
      this.changed();
      return;
    }
    const local = this.stored.local[treeId];
    const pending = this.stored.pending[treeId];
    if (pending?.kind === 'save' && pending.fingerprint === fingerprint) return;
    if (local?.baseline === fingerprint) {
      // Edited and then edited back before the upload went out.
      if (pending?.kind === 'save') {
        delete this.stored.pending[treeId];
        this.save();
        this.changed();
      }
      return;
    }
    // A tree nobody has built anything in is not worth an account slot.
    if (!local && document.selections.length === 0) {
      if (pending) {
        delete this.stored.pending[treeId];
        this.save();
        this.changed();
      }
      return;
    }
    this.stored.pending[treeId] = {kind: 'save', document, fingerprint};
    this.save();
    this.changed();
    this.schedule(PUSH_DEBOUNCE_MS);
  }

  /**
   * Record a tree's content right after it was loaded (a saved session, an import, or a newer
   * synced copy) rather than edited. Loading can legitimately produce less than was saved, for
   * example when a branch cannot be resolved here, so this becomes the comparison point for later
   * edits and is never uploaded over a copy the account already has.
   */
  noteRestored(buildId: string, document: unknown): void {
    if (!isRecord(document) || !Array.isArray(document.selections)) return;
    const treeId = this.treeIdForBuild(buildId);
    if (this.awaitingBaseline.has(treeId)) {
      this.noteLocal(buildId, document);
      return;
    }
    // An edit that was still unsent when the app last closed stays queued exactly as it was.
    if (this.stored.pending[treeId]) return;
    const local = this.stored.local[treeId];
    if (!local) {
      // The account has never seen this tree, so there is nothing a reload could overwrite.
      this.noteLocal(buildId, document);
      return;
    }
    const fingerprint = portableTreeFingerprint(document);
    if (local.baseline === fingerprint) return;
    local.baseline = fingerprint;
    this.save();
  }

  /**
   * Record a tree the app opened by itself, such as the first-run starter. Nobody chose its
   * content, so it is remembered as a comparison point and reaches the account only once edited.
   */
  noteUntouched(buildId: string, document: unknown): void {
    if (!isRecord(document) || !Array.isArray(document.selections)) return;
    const treeId = this.treeIdForBuild(buildId);
    if (this.awaitingBaseline.has(treeId) || this.stored.local[treeId] || this.stored.pending[treeId]) {
      this.noteRestored(buildId, document);
      return;
    }
    this.stored.local[treeId] = {revision: 0, baseline: portableTreeFingerprint(document)};
    this.save();
  }

  /** The next `noteLocal` for this tree describes `revision` as applied here; it is not an edit. */
  expectBaseline(treeId: string, revision: number): void {
    this.awaitingBaseline.set(treeId, revision);
    // Applying a newer copy supersedes an unsent edit of the older one only when the caller
    // decided so; the outbox entry is cleared when the baseline arrives.
  }

  cancelBaseline(treeId: string): void {
    this.awaitingBaseline.delete(treeId);
  }

  deleteTree(treeId: string): void {
    const local = this.stored.local[treeId];
    const summary = this.stored.summaries[treeId];
    delete this.stored.summaries[treeId];
    if (!local && !summary) {
      // Never reached the account: dropping the outbox entry is the whole deletion.
      delete this.stored.pending[treeId];
    } else {
      if (!local && summary) this.stored.local[treeId] = {revision: summary.revision, baseline: null};
      this.stored.pending[treeId] = {kind: 'delete'};
    }
    this.save();
    this.changed();
    this.schedule(0);
  }

  /**
   * Trees another device changed since the app was last told, newest first. Each change is
   * offered once so a tree the user closed is not reopened on every sync.
   */
  takeRemoteChanges(): SyncedTreeSummary[] {
    const offered = this.stored.offered;
    if (this.stored.cursor <= offered) return [];
    const changes = Object.values(this.stored.summaries)
      .filter(
        summary =>
          summary.revision > offered &&
          summary.revision > (this.stored.local[summary.id]?.revision ?? 0),
      )
      .sort((left, right) => right.revision - left.revision);
    this.stored.offered = this.stored.cursor;
    this.save();
    return changes;
  }

  async fetchDocument(treeId: string): Promise<{revision: number; document: unknown} | null> {
    const response = await this.options.request(`/api/sync/trees/${treeId}`);
    if (response.status === 404) return null;
    const body = await this.readJson(response);
    const tree = isRecord(body) ? body.tree : null;
    if (
      !isRecord(tree) ||
      typeof tree.revision !== 'number' ||
      typeof tree.deleted !== 'boolean'
    ) {
      throw new Error('The account returned an invalid tree.');
    }
    if (tree.deleted || tree.document === null) return null;
    return {revision: tree.revision, document: tree.document};
  }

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

  /** Upload the outbox, then learn what changed on the account. Calls never overlap. */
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
    return this.start(false);
  }

  private start(quiet: boolean): Promise<void> {
    this.running = this.runSync(quiet).finally(() => {
      this.running = null;
      if (this.rerun && !this.disposed) {
        this.rerun = false;
        void this.sync();
      }
    });
    return this.running;
  }

  /**
   * Look for changes made elsewhere while a tree is on screen. Nothing is announced unless
   * something arrived or the connection state changed, so a check every few seconds neither
   * flashes "Syncing…" nor redraws the app. Unsent edits already have their own upload scheduled.
   */
  poll(): Promise<void> {
    if (this.disposed || this.running || this.timer !== null) return Promise.resolve();
    // A tree that is too large waits for an edit, so on its own it is nothing to announce.
    if (Object.values(this.stored.pending).some(change => !isTooLargeToSync(change))) {
      return this.sync();
    }
    return this.start(true);
  }

  private async runSync(quiet: boolean): Promise<void> {
    const before = {status: this.status, message: this.message, synced: this.lastSyncedAt !== null};
    if (!quiet) {
      this.status = 'syncing';
      this.changed();
    }
    try {
      await this.push();
      await this.pull();
      if (this.disposed) return;
      this.status = 'idle';
      this.message = this.atLimit
        ? this.options.words?.full ??
          'Your account is at its tree limit. Delete a synced tree to save new ones.'
        : this.hasOversizedTree
          ? 'A tree with more than 2,048 recipes is too large to sync. It stays on this device.'
          : null;
      this.lastSyncedAt = this.now();
      this.retryIndex = 0;
    } catch (error) {
      if (this.disposed) return;
      const refused = error instanceof SyncRequestError;
      this.status = refused ? 'error' : 'offline';
      this.message = refused
        ? error.status === 401
          ? this.options.words?.refused ?? 'Sign in again to keep syncing trees.'
          : error.message
        : 'Offline. Trees will sync when the connection returns.';
      console.warn('Tree sync did not complete.', error);
      // Only an unsent edit justifies waking up again on our own; otherwise the next foreground,
      // sign-in or edit starts the next attempt.
      if (Object.keys(this.stored.pending).length > 0 && !(refused && error.status === 401)) {
        const delay = RETRY_DELAYS_MS[Math.min(this.retryIndex, RETRY_DELAYS_MS.length - 1)];
        this.retryIndex += 1;
        this.schedule(delay);
      }
    } finally {
      if (
        !quiet ||
        this.status !== before.status ||
        this.message !== before.message ||
        !before.synced
      ) {
        this.changed();
      }
    }
  }

  private async readJson(response: Response): Promise<unknown> {
    const body = (await response.json().catch(() => null)) as unknown;
    if (!response.ok) {
      const message = isRecord(body) && typeof body.error === 'string'
        ? body.error
        : 'Account sync is unavailable.';
      throw new SyncRequestError(message, response.status);
    }
    return body;
  }

  private nextBatch(skip: ReadonlySet<string>): Array<[string, PendingChange]> {
    const batch: Array<[string, PendingChange]> = [];
    let bytes = 0;
    for (const entry of Object.entries(this.stored.pending)) {
      if (skip.has(entry[0])) continue;
      const size = entry[1].kind === 'save' ? JSON.stringify(entry[1].document).length : 0;
      if (batch.length > 0 && bytes + size > MAX_PUSH_BYTES) break;
      batch.push(entry);
      bytes += size;
      if (batch.length === MAX_PUSH_CHANGES) break;
    }
    return batch;
  }

  private async push(): Promise<void> {
    this.atLimit = false;
    // The server refuses a whole upload over one bad tree, so a tree that is too large is held
    // back here. It stays queued: an edit may shrink it, and it still counts as unsynced work.
    const refused = new Set(
      Object.entries(this.stored.pending)
        .filter(([, change]) => isTooLargeToSync(change))
        .map(([id]) => id),
    );
    this.hasOversizedTree = refused.size > 0;
    // Each pass either settles an entry or re-queues a kept-both copy under a new ID, which
    // settles on the following pass.
    for (let pass = 0; pass < 64; pass += 1) {
      const batch = this.nextBatch(refused);
      if (batch.length === 0) return;
      const response = await this.options.request('/api/sync/trees', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({
          source: this.options.source,
          changes: batch.map(([id, change]) => ({
            id,
            baseRevision: this.stored.local[id]?.revision ?? 0,
            document: change.kind === 'save' ? change.document : null,
          })),
        }),
      });
      const body = await this.readJson(response);
      const results = isRecord(body) && Array.isArray(body.results) ? body.results : null;
      if (!results || results.length !== batch.length) {
        throw new Error('The account returned an invalid sync result.');
      }
      batch.forEach(([id, sent], index) => this.settle(id, sent, results[index], refused));
      this.save();
      this.changed();
    }
    throw new Error('Tree sync did not settle; it will be retried.');
  }

  private settle(id: string, sent: PendingChange, result: unknown, refused: Set<string>): void {
    if (!isRecord(result) || result.id !== id || typeof result.status !== 'string') {
      throw new Error('The account returned an invalid sync result.');
    }
    const stillPending = this.stored.pending[id];
    const unchangedSinceSend =
      stillPending?.kind === sent.kind &&
      (sent.kind === 'delete' ||
        (stillPending.kind === 'save' && stillPending.fingerprint === sent.fingerprint));

    if (result.status === 'saved') {
      if (typeof result.revision !== 'number' || !Number.isSafeInteger(result.revision)) {
        throw new Error('The account returned an invalid sync revision.');
      }
      if (sent.kind === 'delete') {
        delete this.stored.local[id];
        delete this.stored.summaries[id];
        if (unchangedSinceSend) delete this.stored.pending[id];
        return;
      }
      this.stored.local[id] = {revision: result.revision, baseline: sent.fingerprint};
      const summary = summaryFromDocument(
        id,
        result.revision,
        this.options.source,
        this.now(),
        sent.document,
      );
      if (summary) {
        // The tree still belongs to the world it was made in.
        summary.worldName = this.stored.summaries[id]?.worldName ?? null;
        this.stored.summaries[id] = summary;
      }
      // An edit made while the request was in flight stays queued on top of the new revision.
      if (unchangedSinceSend) delete this.stored.pending[id];
      return;
    }

    if (result.status === 'limit') {
      this.atLimit = true;
      refused.add(id);
      return;
    }

    if (result.status !== 'conflict') throw new Error('The account returned an unknown sync status.');
    const current = isRecord(result.current) ? result.current : null;
    const currentDeleted = !current || current.deleted === true;
    if (sent.kind === 'delete') {
      // Deleted here, edited elsewhere: the edit wins and the tree comes back with the next pull.
      delete this.stored.pending[id];
      delete this.stored.local[id];
      return;
    }
    // The same tree reached this owner twice, as when an account's trees join a world: one copy.
    if (
      !currentDeleted &&
      typeof current?.revision === 'number' &&
      isRecord(current.document) &&
      portableTreeFingerprint(current.document) === sent.fingerprint
    ) {
      this.stored.local[id] = {revision: current.revision, baseline: sent.fingerprint};
      if (unchangedSinceSend) delete this.stored.pending[id];
      return;
    }
    // Edited here and changed elsewhere. Neither side is discarded: this device's version moves
    // to a new account tree, and the account's version of the original stays available.
    const copyId = this.options.newId();
    const queued = this.stored.pending[id];
    delete this.stored.pending[id];
    delete this.stored.local[id];
    if (queued) this.stored.pending[copyId] = queued;
    let aliased = false;
    for (const [buildId, target] of Object.entries(this.stored.aliases)) {
      if (target === id) {
        this.stored.aliases[buildId] = copyId;
        aliased = true;
      }
    }
    if (!aliased) this.setAlias(id, copyId);
    if (!currentDeleted) {
      const rootKey = isRecord(sent.document) && typeof sent.document.rootKey === 'string'
        ? sent.document.rootKey
        : id;
      this.keptBoth = [...this.keptBoth, rootKey];
    }
  }

  private async pull(): Promise<void> {
    for (let page = 0; page < 64; page += 1) {
      const response = await this.options.request(
        `/api/sync/trees?since=${this.stored.cursor}&documents=0`,
      );
      const body = await this.readJson(response);
      if (
        !isRecord(body) ||
        typeof body.cursor !== 'number' ||
        !Number.isSafeInteger(body.cursor) ||
        body.cursor < this.stored.cursor ||
        typeof body.more !== 'boolean' ||
        !Array.isArray(body.trees)
      ) {
        throw new Error('The account returned an invalid tree list.');
      }
      for (const value of body.trees) {
        const summary = requireSummary(value);
        if (!summary) throw new Error('The account returned an invalid tree summary.');
        const {deleted, ...kept} = summary;
        if (deleted) {
          delete this.stored.summaries[summary.id];
          // An unsent local edit of a tree deleted elsewhere is kept: it conflicts on upload and
          // is saved again as its own tree.
          if (!this.stored.pending[summary.id]) delete this.stored.local[summary.id];
        } else if (this.stored.pending[summary.id]?.kind !== 'delete') {
          this.stored.summaries[summary.id] = kept;
        }
      }
      if (body.trees.length > 0 || body.cursor !== this.stored.cursor) {
        this.stored.cursor = body.cursor;
        this.save();
        this.changed();
      }
      if (!body.more) return;
    }
    throw new Error('The account tree list did not finish; it will be retried.');
  }
}
