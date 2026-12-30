import {Modal} from '../ui/nativeUiScale';
import React, {useEffect, useState} from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import {theme} from '../theme.ts';
import {PortableTreeDropZone} from './PortableTreeDropZone';

export function TreeShareModal({
  visible,
  mode = 'share',
  interfaceZoom = 1,
  onClose,
  onShare,
  onShareLink,
  onImport,
  onChooseFile,
}: {
  visible: boolean;
  mode?: 'share' | 'import';
  interfaceZoom?: number;
  onClose: () => void;
  /** Shares the tree as a file; with `onShareLink`, needed only where a tree is open. */
  onShare?: () => Promise<string>;
  /** Makes a link to the tree and hands it over; returns the link to show. */
  onShareLink?: () => Promise<{url: string; message: string}>;
  onImport: (raw: string) => Promise<void>;
  onChooseFile: () => Promise<string | null>;
}) {
  const [raw, setRaw] = useState('');
  const [message, setMessage] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!visible) {
      setRaw('');
      setMessage('');
      setLink('');
      setBusy(false);
    }
  }, [visible]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Tree transfer failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            Platform.OS === 'web'
              ? ({
                  zoom: interfaceZoom,
                  width: `${100 / interfaceZoom}%`,
                  maxWidth: 520 / interfaceZoom,
                  maxHeight: `${88 / interfaceZoom}%`,
                } as unknown as object)
              : null,
          ]}>
          <View style={styles.header}>
            <View style={{flex: 1}}>
              <Text style={styles.title}>{mode === 'import' ? 'Import crafting tree' : 'Share or open a tree'}</Text>
              <Text style={styles.subtitle}>
                {mode === 'import'
                  ? 'Paste a tree link, or drop a .mrtree.json file for this modpack version.'
                  : 'Anyone with the link can open this tree as it is now. They cannot change yours.'}
              </Text>
            </View>
            <TouchableOpacity accessibilityRole="button" onPress={onClose} style={styles.close}>
              <Text style={styles.closeText}>×</Text>
            </TouchableOpacity>
          </View>

          {mode === 'share' && onShareLink && onShare && (
            <View style={styles.actions}>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                style={styles.secondary}
                onPress={() => void run(async () => setMessage(await onShare()))}>
                <Text style={styles.secondaryText}>Share as file</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                disabled={busy}
                style={[styles.primary, {flex: 1}]}
                onPress={() => void run(async () => {
                  const shared = await onShareLink();
                  setLink(shared.url);
                  setMessage(shared.message);
                })}>
                <Text style={styles.primaryText}>{Platform.OS === 'web' ? 'Copy link' : 'Share link'}</Text>
              </TouchableOpacity>
            </View>
          )}
          {!!link && <Text selectable accessibilityLabel={`Tree link ${link}`} style={styles.link}>{link}</Text>}

          <Text style={styles.label}>{mode === 'import' ? 'IMPORT CRAFTING TREE' : 'OPEN A SHARED TREE'}</Text>
          <PortableTreeDropZone
            disabled={busy}
            onDropTree={async dropped => {
              setRaw(dropped);
              await run(() => onImport(dropped));
            }}
          />
          <TextInput
            accessibilityLabel="Tree link or JSON"
            multiline
            value={raw}
            onChangeText={setRaw}
            placeholder="Paste a tree link or .mrtree.json text here…"
            placeholderTextColor={theme.textDim}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
          <View style={styles.actions}>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={busy}
              style={styles.secondary}
              onPress={() =>
                void run(async () => {
                  const selected = await onChooseFile();
                  if (selected !== null) {
                    setRaw(selected);
                    await onImport(selected);
                  }
                })
              }>
              <Text style={styles.secondaryText}>Choose JSON file</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              disabled={busy || raw.trim().length === 0}
              style={[styles.primary, styles.importButton, (busy || !raw.trim()) && styles.disabled]}
              onPress={() => void run(() => onImport(raw.trim()))}>
              <Text style={styles.primaryText}>{busy ? 'Working…' : mode === 'import' ? 'Import tree' : 'Open tree'}</Text>
            </TouchableOpacity>
          </View>
          {!!message && <Text style={styles.message}>{message}</Text>}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    backgroundColor: 'rgba(0,0,0,0.72)',
  },
  card: {
    width: '100%',
    maxWidth: 520,
    maxHeight: '88%',
    padding: 16,
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panel,
  },
  header: {flexDirection: 'row', alignItems: 'flex-start', gap: 8},
  title: {color: theme.text, fontSize: 18, fontWeight: '800'},
  subtitle: {color: theme.textDim, fontSize: 11, lineHeight: 15, marginTop: 3},
  close: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
  closeText: {color: theme.textDim, fontSize: 24, lineHeight: 26},
  label: {color: theme.textDim, fontSize: 9, fontWeight: '800', letterSpacing: 0.8},
  input: {
    minHeight: 150,
    maxHeight: 260,
    padding: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.bg,
    color: theme.text,
    fontSize: 11,
    textAlignVertical: 'top',
  },
  actions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 8},
  primary: {
    minHeight: 40,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: theme.accent,
  },
  primaryText: {color: theme.onAccent, fontSize: 12, fontWeight: '800'},
  instanceButton: {
    minHeight: 58,
    paddingHorizontal: 12,
    paddingVertical: 9,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panelAlt,
  },
  instanceTitle: {color: theme.text, fontSize: 12, fontWeight: '800'},
  instanceCopy: {color: theme.textDim, fontSize: 10, lineHeight: 14, marginTop: 2},
  instanceArrow: {color: theme.accent, fontSize: 24, lineHeight: 26},
  secondary: {
    minHeight: 40,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.borderLight,
  },
  secondaryText: {color: theme.text, fontSize: 12, fontWeight: '700'},
  importButton: {minWidth: 116},
  disabled: {opacity: 0.45},
  link: {color: theme.text, fontSize: 12, lineHeight: 17},
  message: {color: theme.accent, fontSize: 11, lineHeight: 15},
});
