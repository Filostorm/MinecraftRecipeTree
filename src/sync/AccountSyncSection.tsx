import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {useData} from '../data/DataContext';
import {useDatasetCatalog} from '../data/DatasetCatalogContext';
import type {DatasetDescriptor} from '../data/datasetCatalog';
import {theme} from '../theme';
import {type LinkedSyncDevice, useTreeSync} from './TreeSyncContext';
import {groupTreesByPack, itemLabelFromKey} from './treePacks';
import type {SyncedTreeSummary, TreeSyncState} from './treeSyncEngine';

const SOURCE_LABELS: Record<string, string> = {
  minecraft: 'Minecraft',
  web: 'Web',
  ios: 'iPhone or iPad',
  android: 'Android',
};
const VISIBLE_TREES = 8;
const NO_DATASETS: readonly DatasetDescriptor[] = [];

export function syncStatusText(state: TreeSyncState): string {
  if (state.status === 'syncing') return 'Syncing…';
  if (state.message) return state.message;
  if (state.pendingCount > 0) {
    return `${state.pendingCount} ${state.pendingCount === 1 ? 'change' : 'changes'} waiting to upload.`;
  }
  const count = `${state.trees.length} ${state.trees.length === 1 ? 'tree' : 'trees'} on your account`;
  return state.lastSyncedAt === null ? count : `Up to date · ${count}`;
}

export function relativeTime(then: number, now = Date.now()): string {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days} d ago` : new Date(then).toLocaleDateString();
}

/** Account settings block: sync status, the account's trees, and linked Minecraft installs. */
export function AccountSyncSection({onOpenTree}: {onOpenTree?(): void}) {
  const sync = useTreeSync();
  const data = useData();
  const catalog = useDatasetCatalog();
  const [showAllTrees, setShowAllTrees] = useState(false);
  const [expandedPacks, setExpandedPacks] = useState<ReadonlySet<string>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [devices, setDevices] = useState<LinkedSyncDevice[] | null>(null);
  const [checked, setChecked] = useState<{code: string; deviceName: string} | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const {enabled, listDevices} = sync;

  const refreshDevices = useCallback(() => {
    if (!enabled) return;
    void listDevices()
      .then(setDevices)
      .catch(cause => {
        console.error('Linked Minecraft installs could not be loaded.', cause);
        setError(cause instanceof Error ? cause.message : 'Linked devices could not be loaded.');
      });
  }, [enabled, listDevices]);
  useEffect(refreshDevices, [refreshDevices]);

  const run = (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    void operation()
      .catch(cause => {
        console.error('An account sync action failed.', cause);
        setError(cause instanceof Error ? cause.message : 'Account sync request failed.');
      })
      .finally(() => setBusy(false));
  };

  const datasets = catalog.state.status === 'loading' ? NO_DATASETS : catalog.state.datasets;
  const {packTrees, otherPacks} = useMemo(
    () => groupTreesByPack(sync.state.trees, data.descriptor, datasets),
    [data.descriptor, datasets, sync.state.trees],
  );

  if (!enabled) return null;
  const code = sync.linkCodeDraft;
  const shownTrees = showAllTrees ? packTrees : packTrees.slice(0, VISIBLE_TREES);
  const problem = sync.state.status === 'error' || sync.state.status === 'offline' || sync.state.atLimit;

  const treeRow = (tree: SyncedTreeSummary, name: string, dataset: DatasetDescriptor | null) => (
    <View key={tree.id} style={styles.row}>
      <View style={styles.grow}>
        <Text style={styles.rowTitle} numberOfLines={1}>{name}</Text>
        <Text style={styles.rowDetail} numberOfLines={1}>
          {SOURCE_LABELS[tree.source] ?? tree.source} · {relativeTime(tree.updatedAt)}
        </Text>
      </View>
      {confirmDelete === tree.id ? (
        <>
          <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={() => setConfirmDelete(null)}>
            <Text style={styles.buttonText}>Keep</Text>
          </TouchableOpacity>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Delete this tree from every device"
            style={[styles.button, styles.dangerButton]}
            onPress={() => {
              setConfirmDelete(null);
              sync.deleteTree(tree.id);
            }}>
            <Text style={styles.dangerText}>Delete everywhere</Text>
          </TouchableOpacity>
        </>
      ) : (
        <>
          {dataset && (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Open the synced ${name} tree in ${dataset.displayName}`}
              style={styles.button}
              onPress={() => {
                // The request outlives the pack switch; that pack's screen opens the tree.
                sync.requestOpenTree(tree.id);
                onOpenTree?.();
                if (dataset.slug !== data.descriptor.slug) catalog.select(dataset.slug);
              }}>
              <Text style={styles.buttonText}>Open</Text>
            </TouchableOpacity>
          )}
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Delete the synced ${name} tree`}
            style={styles.button}
            onPress={() => setConfirmDelete(tree.id)}>
            <Text style={styles.buttonText}>Delete</Text>
          </TouchableOpacity>
        </>
      )}
    </View>
  );

  return (
    <View style={styles.section}>
      <View style={styles.headingRow}>
        <View style={styles.grow}>
          <Text style={styles.title} accessibilityRole="header">Sync</Text>
          <Text
            accessibilityLiveRegion="polite"
            style={[styles.status, problem && styles.statusProblem]}>
            {syncStatusText(sync.state)}
          </Text>
        </View>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Sync trees, recipe choices and settings now"
          disabled={sync.state.status === 'syncing'}
          style={[styles.button, sync.state.status === 'syncing' && styles.disabled]}
          onPress={sync.syncNow}>
          <Text style={styles.buttonText}>{problem ? 'Retry' : 'Sync now'}</Text>
        </TouchableOpacity>
      </View>
      <Text style={styles.help}>
        Trees and the recipe you choose for each item stay together on your account, here, on your
        other devices and in linked Minecraft installs. Theme, font, graph options, hidden recipe
        stages and collapsed recipe groups follow you between browsers and the app. Downloads and
        zoom stay on each device.
      </Text>
      {sync.recordsMessage && (
        <Text accessibilityLiveRegion="polite" style={[styles.status, styles.statusProblem]}>
          {sync.recordsMessage}
        </Text>
      )}

      {sync.state.keptBoth.length > 0 && (
        <View style={styles.callout}>
          <Text style={styles.calloutText}>
            {sync.state.keptBoth.length === 1 ? 'A tree was' : `${sync.state.keptBoth.length} trees were`} edited
            on two devices at once. Both versions were kept as separate trees.
          </Text>
          <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={sync.acknowledgeKeptBoth}>
            <Text style={styles.buttonText}>OK</Text>
          </TouchableOpacity>
        </View>
      )}

      <Text style={styles.label}>TREES FOR {data.descriptor.displayName.toUpperCase()}</Text>
      {packTrees.length === 0 ? (
        <Text style={styles.help}>No synced trees for this pack yet. Build a tree and it appears here.</Text>
      ) : (
        shownTrees.map(tree => treeRow(tree, data.itemsByKey.get(tree.rootKey)?.n ?? itemLabelFromKey(tree.rootKey), data.descriptor))
      )}
      {packTrees.length > VISIBLE_TREES && (
        <TouchableOpacity accessibilityRole="button" style={styles.linkButton} onPress={() => setShowAllTrees(value => !value)}>
          <Text style={styles.linkText}>{showAllTrees ? 'Show fewer' : `Show all ${packTrees.length}`}</Text>
        </TouchableOpacity>
      )}
      {otherPacks.map(pack => {
        const expanded = expandedPacks.has(pack.key);
        const shown = expanded ? pack.trees : pack.trees.slice(0, VISIBLE_TREES);
        return (
          <React.Fragment key={pack.key}>
            <Text style={styles.label}>
              {(pack.dataset?.displayName ?? pack.name).toUpperCase()} · {pack.minecraftVersion}
            </Text>
            {!pack.dataset && (
              <Text style={styles.help}>
                This pack is not available here, so {pack.trees.length === 1 ? 'this tree opens' : 'these trees open'} only
                in Minecraft.
              </Text>
            )}
            {shown.map(tree => treeRow(tree, itemLabelFromKey(tree.rootKey), pack.dataset))}
            {pack.trees.length > VISIBLE_TREES && (
              <TouchableOpacity
                accessibilityRole="button"
                style={styles.linkButton}
                onPress={() => setExpandedPacks(current => {
                  const next = new Set(current);
                  if (!next.delete(pack.key)) next.add(pack.key);
                  return next;
                })}>
                <Text style={styles.linkText}>{expanded ? 'Show fewer' : `Show all ${pack.trees.length}`}</Text>
              </TouchableOpacity>
            )}
          </React.Fragment>
        );
      })}

      <Text style={styles.label}>LINK MINECRAFT</Text>
      <Text style={styles.help}>
        In the in-game Recipe Tree screen choose Import / Export, then Account sync, and enter the code it shows.
        Only approve a code you started yourself.
      </Text>
      <View style={styles.codeRow}>
        <TextInput
          accessibilityLabel="Minecraft link code"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          placeholder="XXXX-XXXX"
          placeholderTextColor={theme.textDim}
          style={styles.input}
          value={code}
          onChangeText={value => {
            sync.setLinkCodeDraft(value);
            setChecked(null);
          }}
        />
        {checked?.code === code ? (
          <TouchableOpacity
            accessibilityRole="button"
            disabled={busy}
            style={[styles.button, styles.primaryButton, busy && styles.disabled]}
            onPress={() => run(async () => {
              await sync.approveLinkCode(code);
              sync.setLinkCodeDraft('');
              setChecked(null);
              setNotice(`${checked.deviceName} is linked. It starts syncing within a few seconds.`);
              refreshDevices();
            })}>
            <Text style={styles.primaryText}>Link this install</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            accessibilityRole="button"
            disabled={busy || code.trim().length < 8}
            style={[styles.button, (busy || code.trim().length < 8) && styles.disabled]}
            onPress={() => run(async () => {
              const described = await sync.describeLinkCode(code);
              setChecked({code, deviceName: described.deviceName});
            })}>
            <Text style={styles.buttonText}>Check code</Text>
          </TouchableOpacity>
        )}
      </View>
      {checked?.code === code && (
        <Text style={styles.calloutText}>
          This code belongs to “{checked.deviceName}”. Linking lets that install read and change your synced trees.
        </Text>
      )}
      {busy && <ActivityIndicator color={theme.accent} />}
      {notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}

      {devices && devices.length > 0 && (
        <>
          <Text style={styles.label}>LINKED INSTALLS</Text>
          {devices.map(device => (
            <View key={device.id} style={styles.row}>
              <View style={styles.grow}>
                <Text style={styles.rowTitle} numberOfLines={1}>{device.name}</Text>
                <Text style={styles.rowDetail}>Last synced {relativeTime(device.lastUsedAt)}</Text>
              </View>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Unlink ${device.name}`}
                disabled={busy}
                style={styles.button}
                onPress={() => run(async () => {
                  await sync.removeDevice(device.id);
                  refreshDevices();
                })}>
                <Text style={styles.buttonText}>Unlink</Text>
              </TouchableOpacity>
            </View>
          ))}
        </>
      )}
    </View>
  );
}

// Native controls keep the app's 44-point minimum; the denser web card matches the Account modal.
const CONTROL_HEIGHT = Platform.OS === 'web' ? 34 : 44;
const styles = StyleSheet.create({
  section: {gap: 8, padding: 10, borderRadius: 9, backgroundColor: theme.panelAlt},
  headingRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
  grow: {flex: 1, minWidth: 0},
  title: {color: theme.text, fontSize: Platform.OS === 'web' ? 12 : 17, fontWeight: '800'},
  status: {marginTop: 3, color: theme.accent, fontSize: 11, lineHeight: 15},
  statusProblem: {color: theme.danger},
  help: {color: theme.textDim, fontSize: 11, lineHeight: 16},
  label: {marginTop: 4, color: theme.textDim, fontSize: 9, fontWeight: '800', letterSpacing: 0.8},
  row: {flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: CONTROL_HEIGHT},
  rowTitle: {color: theme.text, fontSize: 12, fontWeight: '700'},
  rowDetail: {marginTop: 1, color: theme.textDim, fontSize: 10},
  codeRow: {flexDirection: 'row', alignItems: 'center', gap: 7},
  input: {
    height: CONTROL_HEIGHT,
    minWidth: 0,
    flex: 1,
    paddingHorizontal: 10,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: theme.borderLight,
    color: theme.text,
    backgroundColor: theme.panel,
    fontSize: 13,
    letterSpacing: 1,
  },
  button: {
    minWidth: 62,
    minHeight: CONTROL_HEIGHT,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: theme.borderLight,
  },
  buttonText: {color: theme.text, fontSize: 12, fontWeight: '700'},
  primaryButton: {borderColor: theme.accent, backgroundColor: theme.accent},
  primaryText: {color: theme.bg, fontSize: 12, fontWeight: '800'},
  dangerButton: {borderColor: theme.danger},
  dangerText: {color: theme.danger, fontSize: 12, fontWeight: '800'},
  linkButton: {minHeight: CONTROL_HEIGHT, justifyContent: 'center'},
  linkText: {color: theme.accent, fontSize: 12, fontWeight: '700'},
  callout: {flexDirection: 'row', alignItems: 'center', gap: 8, padding: 8, borderRadius: 7, borderWidth: 1, borderColor: theme.accent},
  calloutText: {flex: 1, color: theme.text, fontSize: 11, lineHeight: 16},
  notice: {color: theme.accent, fontSize: 11},
  error: {color: theme.danger, fontSize: 11},
  disabled: {opacity: 0.42},
});
