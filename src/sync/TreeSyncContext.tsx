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
import {
  IDLE_POLL_MS,
  livePollDelay,
  type SyncedTreeSummary,
  TreeSyncEngine,
  type TreeSyncSource,
  type TreeSyncState,
} from './treeSyncEngine';
import {newTreeId} from './uuid';
import {RecordSyncEngine} from './recordSyncEngine';
import {announceSettingsApplied, onSettingChanged, settingsAdapter} from './syncedSettings';

/** A local edit waits this long for the next one before its tree is serialized. */
const LOCAL_EDIT_DEBOUNCE_MS = 1200;
/** Returning to the app, focusing the window and coming back online often arrive together. */
const FOREGROUND_SYNC_MIN_INTERVAL_MS = 5000;

const SIGNED_OUT_STATE: TreeSyncState = {
  status: 'signed-out',
  message: null,
  atLimit: false,
  pendingCount: 0,
  lastSyncedAt: null,
  trees: [],
  keptBoth: [],
};

export interface LinkedSyncDevice {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
}

interface TreeSyncContextValue {
  /** True while an account is signed in; trees stay device-local otherwise. */
  enabled: boolean;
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
  /** A Minecraft link code waiting to be approved, e.g. from the mod's `/link?code=` address. */
  linkCodeDraft: string;
  setLinkCodeDraft(code: string): void;
  describeLinkCode(code: string): Promise<{deviceName: string; account: string}>;
  approveLinkCode(code: string): Promise<void>;
  listDevices(): Promise<LinkedSyncDevice[]>;
  removeDevice(deviceId: string): Promise<void>;
  /** Recipe choices and settings for the signed-in account; null when signed out. */
  recordEngine(): RecordSyncEngine | null;
  /** Changes whenever recipe choices arrive from the account. */
  choicesVersion: number;
  /** Status of recipe choice and settings sync, when it has something to report. */
  recordsMessage: string | null;
}

const TreeSyncContext = createContext<TreeSyncContextValue | null>(null);

function syncSource(): TreeSyncSource {
  return Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web';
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

export function TreeSyncProvider({children}: {children: React.ReactNode}) {
  const {user} = useUser();
  const userId = user?.id ?? null;
  const engineRef = useRef<TreeSyncEngine | null>(null);
  const [state, setState] = useState<TreeSyncState>(SIGNED_OUT_STATE);
  const [remoteChanges, setRemoteChanges] = useState<SyncedTreeSummary[]>([]);
  const localEdits = useRef(
    new Map<string, {timer: ReturnType<typeof setTimeout> | null; serialize: () => Promise<string>}>(),
  );
  const lastForegroundSync = useRef(0);
  const autoOpened = useRef(new Set<string>());
  const lastLocalEdit = useRef(0);
  const lastRemoteChange = useRef(0);
  const [openRequest, setOpenRequest] = useState<{treeId: string; nonce: number} | null>(null);
  const [linkCodeDraft, setLinkCodeDraft] = useState('');
  const recordEngineRef = useRef<RecordSyncEngine | null>(null);
  const [choicesVersion, setChoicesVersion] = useState(0);
  const [recordsMessage, setRecordsMessage] = useState<string | null>(null);
  const recordEngine = useCallback(() => recordEngineRef.current, []);

  useEffect(() => {
    if (!userId) {
      engineRef.current = null;
      recordEngineRef.current = null;
      setRecordsMessage(null);
      setState(SIGNED_OUT_STATE);
      setRemoteChanges([]);
      setOpenRequest(null);
      return;
    }
    let storage: Storage | null = null;
    try {
      storage = globalThis.localStorage ?? null;
    } catch (error) {
      console.warn('Tree sync progress is kept in memory because localStorage is unavailable.', error);
    }
    const engine = new TreeSyncEngine({
      userId,
      source: syncSource(),
      storage,
      request: (path, init) => accountFetch(path, init),
      newId: newTreeId,
      onChange: () => {
        if (engineRef.current !== engine) return;
        setState(engine.getState());
        const changes = engine.takeRemoteChanges();
        if (changes.length === 0) return;
        lastRemoteChange.current = Date.now();
        setRemoteChanges(current => {
          const byId = new Map(current.map(change => [change.id, change]));
          for (const change of changes) byId.set(change.id, change);
          return [...byId.values()].sort((left, right) => right.revision - left.revision);
        });
      },
    });
    engineRef.current = engine;
    setState(engine.getState());
    setRemoteChanges([]);
    const records = new RecordSyncEngine({
      userId,
      source: syncSource(),
      storage,
      settings: storage ? settingsAdapter(storage) : null,
      request: (path, init) => accountFetch(path, init),
      onRemote: change => {
        if (recordEngineRef.current !== records) return;
        announceSettingsApplied(change.settings);
        if (change.choices) setChoicesVersion(current => current + 1);
      },
      onStatus: () => {
        if (recordEngineRef.current !== records) return;
        const status = records.getStatus();
        setRecordsMessage(status.status === 'error' || status.atLimit ? status.message : null);
      },
    });
    recordEngineRef.current = records;
    const stopSettingReports = onSettingChanged(keys => {
      for (const key of keys) records.noteSettingChanged(key);
    });
    lastForegroundSync.current = Date.now();
    void engine.sync();
    void records.sync();
    const edits = localEdits.current;
    return () => {
      stopSettingReports();
      records.dispose();
      if (recordEngineRef.current === records) recordEngineRef.current = null;
      // Edits queued for the previous account must never be sent as the next one.
      for (const edit of edits.values()) if (edit.timer) clearTimeout(edit.timer);
      edits.clear();
      engine.dispose();
      if (engineRef.current === engine) engineRef.current = null;
    };
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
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
      const engine = engineRef.current;
      if (!engine || !onScreen()) return;
      const lastActivity = Math.max(returnedAt, lastLocalEdit.current, lastRemoteChange.current);
      timer = setTimeout(() => {
        timer = null;
        if (!onScreen()) return;
        const now = Date.now();
        // Trees are what people watch change; choices and settings can follow within a minute.
        if (now - recordsCheckedAt >= IDLE_POLL_MS) {
          recordsCheckedAt = now;
          void recordEngineRef.current?.sync();
        }
        void (engineRef.current?.poll() ?? Promise.resolve()).finally(() => {
          if (!stopped) scheduleCheck();
        });
      }, livePollDelay(engine.getState().status, Date.now() - lastActivity));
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
      void engineRef.current?.sync();
      void recordEngineRef.current?.sync();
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
  }, [userId]);

  const serializeNow = useCallback((buildId: string, serialize: () => Promise<string>) => {
    const engine = engineRef.current;
    if (!engine) return;
    // The serializer reads the live tree synchronously before its first await, so starting it
    // here captures the tree as it is now even if its screen unmounts a moment later.
    void serialize()
      .then(json => {
        if (engineRef.current === engine) engine.noteLocal(buildId, JSON.parse(json));
      })
      .catch(error => {
        console.warn('A recipe tree could not be prepared for account sync.', error);
      });
  }, []);

  const noteLocalTree = useCallback(
    (buildId: string, serialize: () => Promise<string>, restored: boolean) => {
      if (!engineRef.current) return;
      const edits = localEdits.current;
      const waiting = edits.get(buildId);
      if (waiting?.timer) clearTimeout(waiting.timer);
      if (restored) {
        edits.delete(buildId);
        const engine = engineRef.current;
        const untouched = autoOpened.current.delete(buildId);
        void serialize()
          .then(json => {
            if (engineRef.current !== engine) return;
            if (untouched) engine.noteUntouched(buildId, JSON.parse(json));
            else engine.noteRestored(buildId, JSON.parse(json));
          })
          .catch(error => {
            console.warn('A restored recipe tree could not be compared with its synced copy.', error);
            engine.cancelBaseline(engine.treeIdForBuild(buildId));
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
    [serializeNow],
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
      enabled: userId !== null,
      state,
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
        void engineRef.current?.sync();
        void recordEngineRef.current?.sync();
      },
      deleteTree: treeId => engineRef.current?.deleteTree(treeId),
      acknowledgeKeptBoth: () => engineRef.current?.acknowledgeKeptBoth(),
      hasPending: treeId => {
        const engine = engineRef.current;
        if (!engine) return false;
        if (engine.hasPending(treeId)) return true;
        for (const buildId of localEdits.current.keys()) {
          if (engine.treeIdForBuild(buildId) === treeId) return true;
        }
        return false;
      },
      treeIdForBuild: buildId => engineRef.current?.treeIdForBuild(buildId) ?? null,
      buildIdForTree: treeId => engineRef.current?.buildIdForTree(treeId) ?? treeId,
      async fetchTree(treeId) {
        const engine = engineRef.current;
        if (!engine) throw new Error('Sign in to open synced trees.');
        return engine.fetchDocument(treeId);
      },
      expectBaseline: (treeId, revision) => engineRef.current?.expectBaseline(treeId, revision),
      cancelBaseline: treeId => engineRef.current?.cancelBaseline(treeId),
      openRequest,
      requestOpenTree: treeId =>
        setOpenRequest(current => ({treeId, nonce: (current?.nonce ?? 0) + 1})),
      clearOpenRequest: () => setOpenRequest(null),
      linkCodeDraft,
      setLinkCodeDraft,
      async describeLinkCode(code) {
        const body = await accountJson(`/api/sync/link/request?code=${encodeURIComponent(code)}`);
        if (typeof body.deviceName !== 'string' || typeof body.account !== 'string') {
          throw new Error('The link code could not be checked.');
        }
        return {deviceName: body.deviceName, account: body.account};
      },
      async approveLinkCode(code) {
        await accountJson('/api/sync/link/approve', {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({userCode: code}),
        });
      },
      listDevices: listLinkedDevices,
      async removeDevice(deviceId) {
        await accountJson(`/api/sync/devices/${encodeURIComponent(deviceId)}`, {method: 'DELETE'});
      },
      recordEngine,
      choicesVersion,
      recordsMessage,
    }),
    [
      choicesVersion,
      flushLocalTree,
      linkCodeDraft,
      noteLocalTree,
      openRequest,
      recordEngine,
      recordsMessage,
      remoteChanges,
      state,
      userId,
    ],
  );

  return <TreeSyncContext.Provider value={value}>{children}</TreeSyncContext.Provider>;
}

export function useTreeSync(): TreeSyncContextValue {
  const value = useContext(TreeSyncContext);
  if (!value) throw new Error('useTreeSync must be used inside TreeSyncProvider.');
  return value;
}
