import {
  IDLE_POLL_MS,
  type SyncedTreeSummary,
  type TreeSyncEngine,
  type TreeSyncState,
  type TreeSyncStatus,
} from './treeSyncEngine.ts';

/**
 * Several places a device's trees can sync with, seen as one.
 *
 * Each owner (the signed-in account, and every world joined by its code) keeps its own engine,
 * cursor and outbox. A tree stays with the owner that already has it; a new tree goes to the
 * active one, which is the world in use for the open pack, or else the account.
 */

export interface TreeSyncMember {
  /** Changes whenever the credential does. */
  key: string;
  worldId: string | null;
  engine: TreeSyncEngine;
}

export const SIGNED_OUT_STATE: TreeSyncState = {
  status: 'signed-out',
  message: null,
  atLimit: false,
  pendingCount: 0,
  lastSyncedAt: null,
  trees: [],
  keptBoth: [],
};

/** Worst first: one owner's trouble must not hide behind another's success. */
const STATUS_ORDER: readonly TreeSyncStatus[] = ['error', 'offline', 'syncing', 'idle'];

export class TreeSyncHub {
  private list: TreeSyncMember[] = [];
  private activeKey: string | null = null;
  private othersCheckedAt = 0;
  private readonly now: () => number;

  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  members(): readonly TreeSyncMember[] {
    return this.list;
  }

  add(member: TreeSyncMember): void {
    this.list.push(member);
  }

  remove(key: string): void {
    this.list.find(member => member.key === key)?.engine.dispose();
    this.list = this.list.filter(member => member.key !== key);
  }

  setActive(key: string | null): boolean {
    if (this.activeKey === key) return false;
    this.activeKey = key;
    return true;
  }

  private active(): TreeSyncMember | null {
    return this.list.find(member => member.key === this.activeKey) ?? null;
  }

  /** The active owner first, then other worlds, then the account. */
  private ordered(): TreeSyncMember[] {
    const rank = (member: TreeSyncMember) =>
      member.key === this.activeKey ? 0 : member.worldId !== null ? 1 : 2;
    return [...this.list].sort((left, right) => rank(left) - rank(right));
  }

  private ownerOf(treeId: string): TreeSyncMember | null {
    return this.ordered().find(member => member.engine.holdsTree(treeId)) ?? null;
  }

  private forBuild(buildId: string): TreeSyncEngine | null {
    const ordered = this.ordered();
    return (
      ordered.find(member => member.engine.expectsBuild(buildId)) ??
      ordered.find(member => member.engine.holdsBuild(buildId)) ??
      this.active()
    )?.engine ?? null;
  }

  private forTree(treeId: string): TreeSyncEngine | null {
    return (this.ownerOf(treeId) ?? this.active())?.engine ?? null;
  }

  getState(): TreeSyncState {
    if (this.list.length === 0) return SIGNED_OUT_STATE;
    const states = this.ordered().map(member => ({member, state: member.engine.getState()}));
    const status = STATUS_ORDER.find(candidate => states.some(({state}) => state.status === candidate)) ?? 'idle';
    const trees = new Map<string, SyncedTreeSummary>();
    for (const {member, state} of states) {
      for (const tree of state.trees) {
        if (trees.has(tree.id)) continue;
        trees.set(tree.id, member.worldId === null ? tree : {...tree, worldId: member.worldId});
      }
    }
    const synced = states.map(({state}) => state.lastSyncedAt).filter(at => at !== null);
    return {
      status,
      message: states.find(({state}) => state.status === status && state.message)?.state.message ??
        states.find(({state}) => state.message)?.state.message ?? null,
      atLimit: states.some(({state}) => state.atLimit),
      pendingCount: states.reduce((total, {state}) => total + state.pendingCount, 0),
      lastSyncedAt: synced.length > 0 ? Math.max(...synced) : null,
      trees: [...trees.values()].sort((left, right) => right.updatedAt - left.updatedAt),
      keptBoth: states.flatMap(({state}) => state.keptBoth),
    };
  }

  /** Changes made elsewhere, newest first, each from the owner whose copy is shown here. */
  takeRemoteChanges(): SyncedTreeSummary[] {
    const active = this.active();
    return this.list
      .flatMap(member =>
        member.engine.takeRemoteChanges().flatMap((change): SyncedTreeSummary[] => {
          if (this.ownerOf(change.id) !== member) return [];
          if (member.worldId === null) return [change];
          const labelled = {...change, worldId: member.worldId};
          return [member === active ? labelled : {...labelled, background: true}];
        }),
      )
      .sort((left, right) => right.updatedAt - left.updatedAt);
  }

  sync(): Promise<unknown> {
    this.othersCheckedAt = this.now();
    return Promise.all(this.list.map(member => member.engine.sync()));
  }

  /** The world on screen is what people watch; the others can follow within a minute. */
  poll(): Promise<unknown> {
    const now = this.now();
    const everyone = now - this.othersCheckedAt >= IDLE_POLL_MS;
    if (everyone) this.othersCheckedAt = now;
    return Promise.all(
      this.list
        .filter(member => everyone || member.key === this.activeKey)
        .map(member => member.engine.poll()),
    );
  }

  noteLocal(buildId: string, document: unknown): void {
    this.forBuild(buildId)?.noteLocal(buildId, document);
  }

  noteRestored(buildId: string, document: unknown): void {
    this.forBuild(buildId)?.noteRestored(buildId, document);
  }

  noteUntouched(buildId: string, document: unknown): void {
    this.forBuild(buildId)?.noteUntouched(buildId, document);
  }

  cancelBaselineForBuild(buildId: string): void {
    const engine = this.forBuild(buildId);
    engine?.cancelBaseline(engine.treeIdForBuild(buildId));
  }

  hasPending(treeId: string): boolean {
    return this.list.some(member => member.engine.hasPending(treeId));
  }

  treeIdForBuild(buildId: string): string | null {
    return this.forBuild(buildId)?.treeIdForBuild(buildId) ?? null;
  }

  buildIdForTree(treeId: string): string {
    return this.forTree(treeId)?.buildIdForTree(treeId) ?? treeId;
  }

  expectBaseline(treeId: string, revision: number): void {
    this.forTree(treeId)?.expectBaseline(treeId, revision);
  }

  cancelBaseline(treeId: string): void {
    for (const member of this.list) member.engine.cancelBaseline(treeId);
  }

  fetchDocument(treeId: string): Promise<{revision: number; document: unknown} | null> {
    const engine = this.forTree(treeId);
    if (!engine) throw new Error('Enter a sync code or sign in to open synced trees.');
    return engine.fetchDocument(treeId);
  }

  deleteTree(treeId: string): void {
    // An account can hold an older copy of a tree that moved to a world; both have to go.
    for (const member of this.list) {
      if (member.engine.holdsTree(treeId)) member.engine.deleteTree(treeId);
    }
  }

  acknowledgeKeptBoth(): void {
    for (const member of this.list) member.engine.acknowledgeKeptBoth();
  }
}
