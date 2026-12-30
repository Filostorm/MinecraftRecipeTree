import React, {useState} from 'react';
import {ActivityIndicator, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {useData} from '../data/DataContext';
import {useDatasetCatalog} from '../data/DatasetCatalogContext';
import {theme} from '../theme';
import {copyText} from '../ui/clipboard';
import {forgetLinkCode} from './linkCodeArrival';
import {useTreeSync} from './TreeSyncContext';
import {syncStyles as styles} from './syncStyles';
import {
  type SyncedWorld,
  codeIsComplete,
  tidyCode,
  worldFitsPack,
  worldLabel,
} from './syncWorlds';

/** Code entry, and the worlds this device syncs with. */
export function SyncWorldPanel({onOpenPack}: {onOpenPack?(): void}) {
  const sync = useTreeSync();
  const data = useData();
  const catalog = useDatasetCatalog();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [leaving, setLeaving] = useState<string | null>(null);
  const code = sync.linkCodeDraft;
  const ready = codeIsComplete(code) && !busy;

  const run = (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice(null);
    setError(null);
    void operation()
      .catch(cause => {
        console.error('A sync world action failed.', cause);
        setError(cause instanceof Error ? cause.message : 'Recipe Tree could not be reached.');
      })
      .finally(() => setBusy(false));
  };
  const connect = () => {
    if (!ready) return;
    run(async () => {
      const world = await sync.connectWorld(code);
      sync.setLinkCodeDraft('');
      forgetLinkCode();
      setNotice(`Connected to ${world.packName}. Its trees now sync here.`);
    });
  };

  const datasets = catalog.state.status === 'loading' ? [] : catalog.state.datasets;
  const row = (world: SyncedWorld) => {
    const here = worldFitsPack(world, data.descriptor);
    const pack = here ? null : datasets.find(dataset => worldFitsPack(world, dataset));
    const inUse = sync.activeWorld?.id === world.id;
    return (
      <View key={world.id} style={styles.card}>
        <View style={styles.headingRow}>
          <View style={styles.grow}>
            <Text style={styles.rowTitle}>{world.packName}</Text>
            <Text style={styles.rowDetail}>
              {world.worldName ? `${world.worldName} · ` : ''}Minecraft {world.minecraftVersion}
            </Text>
          </View>
          {inUse && <Text style={styles.badge}>In use</Text>}
        </View>
        <View style={styles.codeRow}>
          <Text selectable accessibilityLabel={`Sync code ${world.code}`} style={[styles.codeText, styles.grow]}>
            {world.code}
          </Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel={`Copy the code for ${worldLabel(world)}`}
            style={styles.button}
            onPress={() => run(async () => {
              await copyText(world.code);
              setNotice('Code copied. Enter it on your other device.');
            })}>
            <Text style={styles.buttonText}>Copy</Text>
          </TouchableOpacity>
        </View>
        {leaving === world.id ? (
          <>
            <Text style={styles.help}>
              This pack's trees stop updating here
              {world.account ? ' and on every device signed in to your account' : ''}. If no other
              device uses the code, its synced copies are deleted.
            </Text>
            <View style={styles.actions}>
              <TouchableOpacity accessibilityRole="button" style={styles.button} onPress={() => setLeaving(null)}>
                <Text style={styles.buttonText}>Keep</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                style={[styles.button, styles.dangerButton]}
                onPress={() => run(async () => {
                  await sync.disconnectWorld(world.id);
                  setLeaving(null);
                })}>
                <Text style={styles.dangerText}>Stop syncing</Text>
              </TouchableOpacity>
            </View>
          </>
        ) : (
          <View style={styles.actions}>
            {here && !inUse && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Use the code ${world.code} for new trees`}
                style={styles.button}
                onPress={() => sync.chooseWorld(world)}>
                <Text style={styles.buttonText}>Use this</Text>
              </TouchableOpacity>
            )}
            {pack && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Open ${pack.displayName}`}
                style={styles.button}
                onPress={() => {
                  onOpenPack?.();
                  catalog.select(pack.slug);
                }}>
                <Text style={styles.buttonText}>Open pack</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Stop syncing ${worldLabel(world)}`}
              style={styles.button}
              onPress={() => setLeaving(world.id)}>
              <Text style={styles.buttonText}>Disconnect</Text>
            </TouchableOpacity>
          </View>
        )}
        {!here && !pack && catalog.state.status !== 'loading' && (
          <Text style={styles.help}>This pack is not available here, so its trees open only in Minecraft.</Text>
        )}
      </View>
    );
  };

  return (
    <View style={styles.section}>
      <Text style={styles.label}>CODE FROM MINECRAFT</Text>
      <View style={styles.codeRow}>
        <TextInput
          accessibilityLabel="Sync code from Minecraft"
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          editable={!busy}
          maxLength={14}
          placeholder="XXXXX-XXXXX"
          placeholderTextColor={theme.textDim}
          returnKeyType="go"
          style={[styles.input, styles.codeInput]}
          value={code}
          onChangeText={value => {
            sync.setLinkCodeDraft(tidyCode(value));
            setError(null);
          }}
          onSubmitEditing={connect}
        />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityState={{disabled: !ready}}
          disabled={!ready}
          style={[styles.button, styles.primaryButton, !ready && styles.disabled]}
          onPress={connect}>
          <Text style={styles.primaryText}>Connect</Text>
        </TouchableOpacity>
      </View>
      {busy && <ActivityIndicator color={theme.accent} />}
      {notice && <Text accessibilityRole="alert" style={styles.notice}>{notice}</Text>}
      {error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      <Text style={styles.help}>
        In Minecraft, open Recipe Tree, choose Import / Export, then Sync. Type the code here, or
        choose Open website there and it is filled in for you.
      </Text>
      <Text style={styles.help}>
        {sync.signedIn
          ? 'Your account remembers these codes on all your devices. Anyone you give a code to can see and change its trees.'
          : 'No account needed. Sign in only if you want your own trees and codes to follow you to other devices. Anyone with a code can see and change its trees.'}
      </Text>
      {sync.worlds.length > 0 && <Text style={styles.label}>CONNECTED PACKS</Text>}
      {sync.worlds.map(row)}
    </View>
  );
}
