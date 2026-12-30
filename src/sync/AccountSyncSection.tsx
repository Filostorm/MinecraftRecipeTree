import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Text, TouchableOpacity, View} from 'react-native';
import {useData} from '../data/DataContext';
import {useDatasetCatalog} from '../data/DatasetCatalogContext';
import type {DatasetDescriptor} from '../data/datasetCatalog';
import {theme} from '../theme';
import {type LinkedSyncDevice, useTreeSync} from './TreeSyncContext';
import {syncStyles as styles} from './syncStyles';
import {NO_WORLD, groupTreesByPack, itemLabelFromKey, treesOfWorld, worldChoices} from './treePacks';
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
  const count = `${state.trees.length} ${state.trees.length === 1 ? 'tree' : 'trees'} synced`;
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

/** Sync status, every synced tree, and Minecraft installs linked to the account itself. */
export function AccountSyncSection({onOpenTree, onSyncWorld}: {
  onOpenTree?(): void;
  /** Opens code entry; left out where it is already on screen. */
  onSyncWorld?(): void;
}) {
  const sync = useTreeSync();
  const data = useData();
  const catalog = useDatasetCatalog();
  const [showAllTrees, setShowAllTrees] = useState(false);
  const [expandedPacks, setExpandedPacks] = useState<ReadonlySet<string>>(new Set());
  const [chosenWorld, setChosenWorld] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [devices, setDevices] = useState<LinkedSyncDevice[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {enabled, signedIn, listDevices} = sync;

  const refreshDevices = useCallback(() => {
    if (!signedIn) {
      setDevices(null);
      return;
    }
    void listDevices()
      .then(setDevices)
      .catch(cause => {
        console.error('Linked Minecraft installs could not be loaded.', cause);
        setError(cause instanceof Error ? cause.message : 'Linked devices could not be loaded.');
      });
  }, [listDevices, signedIn]);
  useEffect(refreshDevices, [refreshDevices]);

  const run = (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void operation()
      .catch(cause => {
        console.error('An account sync action failed.', cause);
        setError(cause instanceof Error ? cause.message : 'Account sync request failed.');
      })
      .finally(() => setBusy(false));
  };

  const datasets = catalog.state.status === 'loading' ? NO_DATASETS : catalog.state.datasets;
  const worlds = useMemo(() => worldChoices(sync.state.trees), [sync.state.trees]);
  // The last tree of a chosen world can go away on another device.
  const world = chosenWorld !== null && worlds.includes(chosenWorld) ? chosenWorld : null;
  const {packTrees, otherPacks} = useMemo(
    () => groupTreesByPack(treesOfWorld(sync.state.trees, world), data.descriptor, datasets),
    [data.descriptor, datasets, sync.state.trees, world],
  );

  const syncWorldButton = onSyncWorld && (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel="Sync world: enter a code from Minecraft"
      style={[styles.button, styles.primaryButton]}
      onPress={onSyncWorld}>
      <Text style={styles.primaryText}>Sync world</Text>
    </TouchableOpacity>
  );
  if (!enabled) {
    return syncWorldButton ? (
      <View style={styles.section}>
        <Text style={styles.title} accessibilityRole="header">Sync with Minecraft</Text>
        <Text style={styles.help}>
          Enter the code Minecraft shows to keep trees together with the game. No account needed.
        </Text>
        {syncWorldButton}
      </View>
    ) : null;
  }
  const shownTrees = showAllTrees ? packTrees : packTrees.slice(0, VISIBLE_TREES);
  const problem = sync.state.status === 'error' || sync.state.status === 'offline' || sync.state.atLimit;

  const treeRow = (tree: SyncedTreeSummary, name: string, dataset: DatasetDescriptor | null) => (
    <View key={tree.id} style={styles.row}>
      <View style={styles.grow}>
        <Text style={styles.rowTitle} numberOfLines={1}>{name}</Text>
        <Text style={styles.rowDetail} numberOfLines={1}>
          {SOURCE_LABELS[tree.source] ?? tree.source} · {relativeTime(tree.updatedAt)}
          {tree.worldName ? ` · ${tree.worldName}` : ''}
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
      {syncWorldButton}
      <Text style={styles.help}>
        {signedIn
          ? 'Trees and recipe choices stay together across your devices and connected worlds. Theme, font and graph options follow your account. Downloads and zoom stay on each device.'
          : 'Trees and recipe choices for connected packs stay together with everyone who has the code. Sign in to keep your other trees and settings too.'}
      </Text>
      {sync.recordsMessage && (
        <Text accessibilityLiveRegion="polite" style={[styles.status, styles.statusProblem]}>
          {sync.recordsMessage}
        </Text>
      )}

      {sync.treeMessage && (
        <Text accessibilityLiveRegion="polite" style={[styles.status, styles.statusProblem]}>
          {sync.treeMessage}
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

      {worlds.length > 0 && (
        <View style={styles.actions} accessibilityRole="radiogroup" accessibilityLabel="Show trees from">
          {[null, ...worlds].map(name => {
            const chosen = name === world;
            const label = name === null ? 'All worlds' : name === NO_WORLD ? 'No world' : name;
            return (
              <TouchableOpacity
                key={name ?? '*'}
                accessibilityRole="radio"
                accessibilityState={{checked: chosen}}
                accessibilityLabel={label}
                style={[styles.button, chosen && styles.primaryButton]}
                onPress={() => setChosenWorld(name)}>
                <Text numberOfLines={1} style={chosen ? styles.primaryText : styles.buttonText}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}
      <Text style={styles.label}>TREES FOR {data.descriptor.displayName.toUpperCase()}</Text>
      {packTrees.length === 0 ? (
        <Text style={styles.help}>
          {world === null
            ? 'No synced trees for this pack yet. Build a tree and it appears here.'
            : 'No trees for this pack from that world.'}
        </Text>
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

      {busy && <ActivityIndicator color={theme.accent} />}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}

      {devices && devices.length > 0 && (
        <>
          <Text style={styles.label}>MINECRAFT LINKED TO YOUR ACCOUNT</Text>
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
