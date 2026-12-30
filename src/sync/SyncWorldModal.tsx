import React from 'react';
import {Platform, Pressable, ScrollView, Text, TouchableOpacity, View, useWindowDimensions} from 'react-native';
import {Modal} from '../ui/nativeUiScale';
import {useSafeAreaInsets} from '../ui/safeArea';
import {AccountSyncSection} from './AccountSyncSection';
import {SyncWorldPanel} from './SyncWorldPanel';
import {useTreeSync} from './TreeSyncContext';
import {syncStyles as styles} from './syncStyles';

/** Connects this device to a Minecraft world by its code; works without an account. */
export function SyncWorldModal({interfaceZoom = 1, onClose}: {interfaceZoom?: number; onClose(): void}) {
  const sync = useTreeSync();
  const insets = useSafeAreaInsets();
  const {height} = useWindowDimensions();
  const web = Platform.OS === 'web';
  const cardScale = web
    ? ({zoom: interfaceZoom, width: `${100 / interfaceZoom}%`, maxWidth: 480 / interfaceZoom, maxHeight: (height - 32) / interfaceZoom} as object)
    : null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        accessible={false}
        // Near the top on phones, so the keyboard never covers the code.
        style={[styles.backdrop, !web && {justifyContent: 'flex-start', paddingTop: insets.top + 12, paddingBottom: insets.bottom + 12}]}
        onPress={onClose}>
        <Pressable accessible={false} accessibilityViewIsModal style={[styles.dialog, cardScale]} onPress={() => {}}>
          <View style={styles.headingRow}>
            <View style={styles.grow}>
              <Text style={styles.dialogTitle} accessibilityRole="header">Sync world</Text>
              <Text style={styles.status}>Keep trees together with Minecraft</Text>
            </View>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close sync world" style={styles.close} onPress={onClose}>
              <Text style={styles.closeText}>✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView style={styles.dialogScroll} contentContainerStyle={styles.dialogContent} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
            <SyncWorldPanel onOpenPack={onClose} />
            {/* On the site only a signed-in account has a settings window to list trees in. */}
            {web && !sync.signedIn && sync.enabled && <AccountSyncSection onOpenTree={onClose} />}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
