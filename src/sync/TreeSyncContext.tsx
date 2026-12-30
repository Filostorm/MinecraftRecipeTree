import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {AppState, Platform} from 'react-native';
import {useUser} from '../account/UserContext';
import {accountFetch} from '../account/supabaseClient';
import type {DatasetDescriptor} from '../data/datasetCatalog';
import {
  IDLE_POLL_MS,
  livePollDelay,
  type SyncedTreeSummary,
  TreeSyncEngine,
  type TreeSyncSource,
  type TreeSyncState,
} from './treeSyncEngine';
import type {PortableRecipeTree} from '../graph/portableTree';
import {SIGNED_OUT_STATE, TreeSyncHub} from './treeSyncHub';
import {newTreeId} from './uuid';
import {worldFetch} from './worldFetch';
import {RecordSyncEngine} from './recordSyncEngine';
import {SyncWorldStore, type SyncedWorld} from './syncWorlds';
import {announceSettingsApplied, onSettingChanged, settingsAdapter} from './syncedSettings';

/** A local edit waits this long for the next one before its tree is serialized. */
const LOCAL_EDIT_DEBOUNCE_MS = 1200;
/** Returning to the app, focusing the window and coming back online often arrive together. */
const FOREGROUND_SYNC_MIN_INTERVAL_MS = 5000;

const WORLD_WORDS = {
  refused: 'A sync code no longer works on this device. Enter it again.',
  full: 'This code holds as many trees as it can. Delete a synced tree to save new ones.',
};

export interface LinkedSyncDevice {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
}

interface TreeSyncContextValue {
  /** True with an account or a sync code; trees stay device-local otherwise. */
  enabled: boolean;
  signedIn: boolean;
  /** Where the open pack syncs; changes once that owner is ready to receive trees. */
  owner: string | null;
  /** Worlds joined by their code, most recent first. */
  worlds: readonly SyncedWorld[];
  /** The world that trees of the open pack sync with. */
  activeWorld: SyncedWorld | null;
  /** Tells sync which pack is on screen. */
  setPack(pack: PackDescriptor): void;
  /** Joins the world with this code; no account is needed. */
  connectWorld(code: string): Promise<SyncedWorld>;
  chooseWorld(world: SyncedWorld): void;
  disconnectWorld(worldId: string): Promise<void>;
  state: TreeSyncState;
  /** Trees changed on another device and not yet opened here, newest first. */
  remoteChanges: readonly SyncedTreeSummary[];
  dismissRemoteChanges(ids: readonly string[]): void;
  /**
   * Report that an open tree changed. `serialize` produces its portable JSON; it is called after
   * a short quiet period, or at once when `restored` says the content was just loaded rather than
   * edited, so a reload is never mistaken for an edit.
   */
  noteLocalTree(buildId: string, serialize: () => Promise<string>, restored: boolean): void;
  /** The app opened this build by itself; it is not saved to the account until it is edited. */
  markAutoOpened(buildId: string): void;
  /** When a tree was last edited on this device, so a synced tree need not interrupt the work. */
  lastLocalEditAt(): number;
  /** Serialize any waiting edit of this tree now, before its screen goes away. */
  flushLocalTree(buildId: string): void;
  syncNow(): void;
  deleteTree(treeId: string): void;
  acknowledgeKeptBoth(): void;
  /** True while an edit of this tree is still waiting to be serialized or uploaded. */
  hasPending(treeId: string): boolean;
  treeIdForBuild(buildId: string): string | null;
  buildIdForTree(treeId: string): string;
  fetchTree(treeId: string): Promise<{revision: number; document: unknown} | null>;
  /** The next serialization of this tree is `revision` as loaded here, not a local edit. */
  expectBaseline(treeId: string, revision: number): void;
  cancelBaseline(treeId: string): void;
  /** A synced tree the user asked to open; the loaded pack's screen picks it up and clears it. */
  openRequest: {treeId: string; nonce: number} | null;
  requestOpenTree(treeId: string): void;
  clearOpenRequest(): void;
  /** A code waiting to be entered, e.g. from the mod's `/link?code=` address. */
  linkCodeDraft: string;
  setLinkCodeDraft(code: string): void;
  /** A tree opened by its link, kept while its pack loads; that pack's screen opens it. */
  sharedTree: PortableRecipeTree | null;
  setSharedTree(tree: PortableRecipeTree | null): void;
  listDevices(): Promise<LinkedSyncDevice[]>;
  removeDevice(deviceId: string): Promise<void>;
  /** Recipe choices for the open pack: its world's, or the account's; null without either. */
  recordEngine(): RecordSyncEngine | null;
  /** Changes whenever recipe choices arrive from the account. */
  choicesVersion: number;
  /** Status of recipe choice and settings sync, when it has something to report. */
  recordsMessage: string | null;
  /** Why a tree open here cannot sync, or null. */
  treeMessage: string | null;
}

type PackDescriptor = Pick<DatasetDescriptor, 'minecraftVersion' | 'displayName' | 'slug'>;

const TreeSyncContext = createContext<TreeSyncContextValue | null>(null);

function syncSource(): TreeSyncSource {
  return Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
}

function deviceStorage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch (error) {
    console.warn('Tree sync progress is kept in memory because localStorage is unavailable.', error);
    return null;
  }
}

async function accountJson(path: string, init?: RequestInit): Promise<Record<string, unknown>> {
  const response = await accountFetch(path, init);
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !body) {
    throw new Error(
      typeof body?.error === 'string' ? body.error : 'Account sync is unavailable.',
    );
  }
  return body;
}

// Outside the provider so its identity never changes: the Account dialog loads the list when it does.
async function listLinkedDevices(): Promise<LinkedSyncDevice[]> {
  const body = await accountJson('/api/sync/devices');
  if (!Array.isArray(body.devices)) throw new Error('Linked devices could not be loaded.');
  return body.devices as LinkedSyncDevice[];
}

const accountKey = (userId: string) => `account:${userId}`;
const worldKey = (world: SyncedWorld) => `world:${world.id}:${world.token}`;

export function TreeSyncProvider({children}: {children: React.ReactNode}) {
  const {user} = useUser();
  const userId = user?.id ?? null;
  const hubRef = useRef<TreeSyncHub | null>(null);
  hubRef.current ??= new TreeSyncHub();
  const hub = hubRef.current;
  const recordEngines = useRef(new Map<string, RecordSyncEngine>());
  const activeKey = useRef<string | null>(null);
  const [owner, setOwner] = useState<string | null>(null);
  const [unsyncable, setUnsyncable] = useState<ReadonlySet<string>>(new Set());
  const markSyncable = useCallback((buildId: string, syncable: boolean) => {
    setUnsyncable(current => {
      if (current.has(buildId) !== syncable) return current;
      const next = new Set(current);
      if (syncable) next.delete(buildId);
      else next.add(buildId);
      return next;
    });
  }, []);
  const userIdRef = useRef(userId);
  userIdRef.current = userId;
  const [state, setState] = useState<TreeSyncState>(SIGNED_OUT_STATE);
  const [remoteChanges, setRemoteChanges] = useState<SyncedTreeSummary[]>([]);
  // Read after mounting: the server renders without this device's worlds.
  const [worlds, setWorlds] = useState<readonly SyncedWorld[]>([]);
  const [pack, setPack] = useState<PackDescriptor | null>(null);
  const storeRef = useRef<SyncWorldStore | null>(null);
  const worldStore = useCallback(() => {
    storeRef.current ??= new SyncWorldStore({
      storage: deviceStorage(),
      deviceName: Platform.OS === 'ios' ? 'iPhone app' : Platform.OS === 'android' ? 'Android app' : 'Website',
      worldRequest: worldFetch,
      accountRequest: (path, init) => accountFetch(path, init),
      onChange: () => setWorlds(storeRef.current?.worlds(userIdRef.current) ?? []),
    });
    return storeRef.current;
  }, []);
  const localEdits = useRef(
    new Map<string, {timer: ReturnType<typeof setTimeout> | null; serialize: () => Promise<string>}>(),
  );
  const lastForegroundSync = useRef(0);
  const autoOpened = useRef(new Set<string>());
  const lastLocalEdit = useRef(0);
  const lastRemoteChange = useRef(0);
  const [openRequest, setOpenRequest] = useState<{treeId: string; nonce: number} | null>(null);
  const [linkCodeDraft, setLinkCodeDraft] = useState('');
  const [sharedTree, setSharedTree] = useState<PortableRecipeTree | null>(null);
  const [choicesVersion, setChoicesVersion] = useState(0);
  const [recordsMessage, setRecordsMessage] = useState<string | null>(null);
  const recordEngine = useCallback(
    () => (activeKey.current === null ? null : recordEngines.current.get(activeKey.current) ?? null),
    [],
  );

  /** The account's worlds join this device, and worlds joined here join the account. */
  const reconcileWorlds = useCallback(() => {
    const account = userIdRef.current;
    if (!account) return;
    void worldStore().reconcile(account).catch(error => {
      console.warn('The sync codes of this account could not be brought up to date.', error);
    });
  }, [worldStore]);

  useEffect(() => {
    setWorlds(worldStore().worlds(userId));
    if (!userId) return;
    reconcileWorlds();
    const edits = localEdits.current;
    return () => {
      // Edits queued for the previous account must never be sent as the next one.
      for (const edit of edits.values()) if (edit.timer) clearTimeout(edit.timer);
      edits.clear();
      setRemoteChanges([]);
      setUnsyncable(new Set());
      setOpenRequest(null);
    };
  }, [reconcileWorlds, userId, worldStore]);

  // One engine per owner: the account, and every world. A world's token is part of its identity.
  useEffect(() => {
    const storage = deviceStorage();
    const wanted = new Map<string, SyncedWorld | null>();
    if (userId) wanted.set(accountKey(userId), null);
    for (const world of worlds) wanted.set(worldKey(world), world);
    for (const {key} of [...hub.members()]) {
      if (wanted.has(key)) continue;
      hub.remove(key);
      recordEngines.current.get(key)?.dispose();
      recordEngines.current.delete(key);
    }
    const refresh = () => {
      setState(hub.getState());
      const changes = hub.takeRemoteChanges();
      if (changes.length === 0) return;
      lastRemoteChange.current = Date.now();
      setRemoteChanges(current => {
        const byId = new Map(current.map(change => [change.id, change]));
        for (const change of changes) byId.set(change.id, change);
        return [...byId.values()].sort((left, right) => right.updatedAt - left.updatedAt);
      });
    };
    for (const [key, world] of wanted) {
      if (hub.members().some(member => member.key === key)) continue;
      const current = () => hub.members().some(member => member.key === key);
      const request = (path: string, init?: RequestInit) =>
        world ? worldFetch(world.token, path, init) : accountFetch(path, init);
      const shared = {userId: world ? `world-${world.id}` : userId!, source: syncSource(), storage, request};
      const engine = new TreeSyncEngine({
        ...shared,
        newId: newTreeId,
        ...(world ? {words: WORLD_WORDS} : {}),
        onChange: () => {
          if (current()) refresh();
        },
      });
      const records = new RecordSyncEngine({
        ...shared,
        // Settings are about a person, so only an account carries them.
        settings: storage && !world ? settingsAdapter(storage) : null,
        onRemote: change => {
          if (!current()) return;
          announceSettingsApplied(change.settings);
          if (change.choices) setChoicesVersion(version => version + 1);
        },
        onStatus: () => {
          if (!current()) return;
          const troubled = [...recordEngines.current.values()]
            .map(other => other.getStatus())
            .find(status => status.status === 'error' || status.atLimit);
          setRecordsMessage(troubled?.message ?? null);
        },
      });
      hub.add({key, worldId: world?.id ?? null, engine});
      recordEngines.current.set(key, records);
      lastForegroundSync.current = Date.now();
      void engine.sync();
      void records.sync();
    }
    if (wanted.size === 0) setRecordsMessage(null);
    setState(hub.getState());
  }, [hub, userId, worlds]);

  const activeWorld = useMemo(
    () => (pack ? worldStore().worldForPack(userId, pack) : null),
    // `worlds` changes with every choice the store records.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pack, userId, worldStore, worlds],
  );
  // After the engines above, so the active one exists by the time its choices are applied.
  useEffect(() => {
    const key = activeWorld ? worldKey(activeWorld) : userId ? accountKey(userId) : null;
    activeKey.current = key;
    if (!hub.setActive(key)) return;
    setOwner(key);
    setState(hub.getState());
    setChoicesVersion(version => version + 1);
  }, [activeWorld, hub, userId]);

  useEffect(() => {
    if (!userId) return;
    const stop = onSettingChanged(keys => {
      for (const key of keys) recordEngines.current.get(accountKey(userId))?.noteSettingChanged(key);
    });
    return stop;
  }, [userId]);

  useEffect(() => {
    const engines = recordEngines.current;
    return () => {
      for (const {key} of [...hub.members()]) hub.remove(key);
      for (const records of engines.values()) records.dispose();
      engines.clear();
    };
  }, [hub]);

  const syncRecords = useCallback(() => {
    for (const records of recordEngines.current.values()) void records.sync();
  }, []);

  const enabled = userId !== null || worlds.length > 0;
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let recordsCheckedAt = Date.now();
    let returnedAt = Date.now();
    let stopped = false;
    const onScreen = () =>
      Platform.OS === 'web'
        ? typeof document !== 'undefined' && document.visibilityState === 'visible'
        : AppState.currentState === 'active';
    // Checks run only while the app is on screen; returning to it syncs at once and resumes them.
    const scheduleCheck = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      if (!onScreen()) return;
      const lastActivity = Math.max(returnedAt, lastLocalEdit.current, lastRemoteChange.current);
      timer = setTimeout(() => {
        timer = null;
        if (!onScreen()) return;
        const now = Date.now();
        // Trees are what people watch change; choices and settings can follow within a minute.
        if (now - recordsCheckedAt >= IDLE_POLL_MS) {
          recordsCheckedAt = now;
          syncRecords();
          reconcileWorlds();
        }
        void hub.poll().finally(() => {
          if (!stopped) scheduleCheck();
        });
      }, livePollDelay(hub.getState().status, Date.now() - lastActivity));
    };
    const stop = () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
    scheduleCheck();
    const foreground = () => {
      const now = Date.now();
      returnedAt = now;
      scheduleCheck();
      if (now - lastForegroundSync.current < FOREGROUND_SYNC_MIN_INTERVAL_MS) return;
      lastForegroundSync.current = now;
      void hub.sync();
      syncRecords();
      reconcileWorlds();
    };
    if (Platform.OS !== 'web') {
      const subscription = AppState.addEventListener('change', next => {
        if (next === 'active') foreground();
      });
      return () => {
        stop();
        subscription.remove();
      };
    }
    if (typeof window === 'undefined' || typeof document === 'undefined') return stop;
    const visible = () => {
      if (document.visibilityState === 'visible') foreground();
    };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', foreground);
    window.addEventListener('online', foreground);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', visible);
      window.removeEventListener('focus', foreground);
      window.removeEventListener('online', foreground);
    };
  }, [enabled, hub, reconcileWorlds, syncRecords]);

  const serializeNow = useCallback((buildId: string, serialize: () => Promise<string>) => {
    const account = userIdRef.current;
    // The serializer reads the live tree synchronously before its first await, so starting it
    // here captures the tree as it is now even if its screen unmounts a moment later.
    void serialize()
      .then(json => {
        if (userIdRef.current === account) hub.noteLocal(buildId, JSON.parse(json));
        markSyncable(buildId, true);
      })
      .catch(error => {
        console.warn('A recipe tree could not be prepared for sync.', error);
        markSyncable(buildId, false);
      });
  }, [hub, markSyncable]);

  const noteLocalTree = useCallback(
    (buildId: string, serialize: () => Promise<string>, restored: boolean) => {
      if (hub.members().length === 0) return;
      const edits = localEdits.current;
      const waiting = edits.get(buildId);
      if (waiting?.timer) clearTimeout(waiting.timer);
      if (restored) {
        edits.delete(buildId);
        const account = userIdRef.current;
        const untouched = autoOpened.current.delete(buildId);
        void serialize()
          .then(json => {
            if (userIdRef.current !== account) return;
            if (untouched) hub.noteUntouched(buildId, JSON.parse(json));
            else hub.noteRestored(buildId, JSON.parse(json));
            markSyncable(buildId, true);
          })
          .catch(error => {
            console.warn('A restored recipe tree could not be compared with its synced copy.', error);
            hub.cancelBaselineForBuild(buildId);
            markSyncable(buildId, false);
          });
        return;
      }
      lastLocalEdit.current = Date.now();
      edits.set(buildId, {
        serialize,
        timer: setTimeout(() => {
          edits.delete(buildId);
          serializeNow(buildId, serialize);
        }, LOCAL_EDIT_DEBOUNCE_MS),
      });
    },
    [hub, markSyncable, serializeNow],
  );

  const flushLocalTree = useCallback(
    (buildId: string) => {
      const waiting = localEdits.current.get(buildId);
      if (!waiting) return;
      if (waiting.timer) clearTimeout(waiting.timer);
      localEdits.current.delete(buildId);
      serializeNow(buildId, waiting.serialize);
    },
    [serializeNow],
  );

  const value = useMemo<TreeSyncContextValue>(
    () => ({
      enabled,
      signedIn: userId !== null,
      owner,
      worlds,
      activeWorld,
      setPack,
      connectWorld: code => worldStore().connect(code, userId),
      chooseWorld: world => worldStore().choose(world),
      disconnectWorld: worldId => worldStore().disconnect(worldId, userId),
      state,
      treeMessage:
        unsyncable.size === 0
          ? null
          : unsyncable.size === 1
            ? 'One tree stays only on this device: a recipe in it cannot be recognized elsewhere.'
            : `${unsyncable.size} trees stay only on this device: a recipe in each cannot be recognized elsewhere.`,
      remoteChanges,
      dismissRemoteChanges(ids) {
        if (ids.length === 0) return;
        const dismissed = new Set(ids);
        setRemoteChanges(current => current.filter(change => !dismissed.has(change.id)));
      },
      noteLocalTree,
      markAutoOpened: buildId => {
        autoOpened.current.add(buildId);
      },
      lastLocalEditAt: () => lastLocalEdit.current,
      flushLocalTree,
      syncNow: () => {
        void hub.sync();
        syncRecords();
        reconcileWorlds();
      },
      deleteTree: treeId => hub.deleteTree(treeId),
      acknowledgeKeptBoth: () => hub.acknowledgeKeptBoth(),
      hasPending: treeId => {
        if (hub.hasPending(treeId)) return true;
        for (const buildId of localEdits.current.keys()) {
          if (hub.treeIdForBuild(buildId) === treeId) return true;
        }
        return false;
      },
      treeIdForBuild: buildId => hub.treeIdForBuild(buildId),
      buildIdForTree: treeId => hub.buildIdForTree(treeId),
      fetchTree: async treeId => hub.fetchDocument(treeId),
      expectBaseline: (treeId, revision) => hub.expectBaseline(treeId, revision),
      cancelBaseline: treeId => hub.cancelBaseline(treeId),
      openRequest,
      requestOpenTree: treeId =>
        setOpenRequest(current => ({treeId, nonce: (current?.nonce ?? 0) + 1})),
      clearOpenRequest: () => setOpenRequest(null),
      linkCodeDraft,
      setLinkCodeDraft,
      sharedTree,
      setSharedTree,
      listDevices: listLinkedDevices,
      async removeDevice(deviceId) {
        await accountJson(`/api/sync/devices/${encodeURIComponent(deviceId)}`, {method: 'DELETE'});
      },
      recordEngine,
      choicesVersion,
      recordsMessage,
    }),
    [
      activeWorld,
      choicesVersion,
      enabled,
      flushLocalTree,
      hub,
      owner,
      linkCodeDraft,
      noteLocalTree,
      openRequest,
      sharedTree,
      reconcileWorlds,
      recordEngine,
      recordsMessage,
      remoteChanges,
      state,
      syncRecords,
      unsyncable,
      userId,
      worldStore,
      worlds,
    ],
  );

  return <TreeSyncContext.Provider value={value}>{children}</TreeSyncContext.Provider>;
}

export function useTreeSync(): TreeSyncContextValue {
  const value = useContext(TreeSyncContext);
  if (!value) throw new Error('useTreeSync must be used inside TreeSyncProvider.');
  return value;
}
