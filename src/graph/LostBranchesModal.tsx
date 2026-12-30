import React from 'react';
import {Platform, ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {ItemIcon} from '../components/ItemIcon';
import {theme} from '../theme';
import {Modal} from '../ui/nativeUiScale';
import type {LostBranch} from './treeOpening';

/** Which parts of a tree could not be brought back, and why. */
export function LostBranchesModal({
  branches,
  itemNameFor,
  interfaceZoom,
  onClose,
}: {
  branches: readonly LostBranch[] | null;
  itemNameFor: (itemKey: string) => string;
  interfaceZoom: number;
  onClose: () => void;
}) {
  return (
    <Modal visible={branches !== null} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            Platform.OS === 'web'
              ? ({
                  zoom: interfaceZoom,
                  width: `${100 / interfaceZoom}%`,
                  maxWidth: 560 / interfaceZoom,
                  maxHeight: `${88 / interfaceZoom}%`,
                } as unknown as object)
              : null,
          ]}>
          <View>
            <Text style={styles.title}>Left out of this tree</Text>
            <Text style={styles.subtitle}>
              These steps could not be brought back. Everything else is in place.
            </Text>
          </View>
          <ScrollView style={styles.scroll} contentContainerStyle={styles.list}>
            {branches?.map((branch, index) => (
              <View key={index} style={styles.branch}>
                <ItemIcon itemKey={branch.itemKey} size={32} />
                <View style={styles.branchText}>
                  <Text style={styles.itemName}>{itemNameFor(branch.itemKey)}</Text>
                  {branch.trail.length > 0 && (
                    <Text style={styles.trail}>in {branch.trail.map(itemNameFor).join(' › ')}</Text>
                  )}
                  <Text selectable style={styles.reason}>
                    {branch.reason}
                    {branch.stepsBelow > 0 && ` ${stepsBelowText(branch.stepsBelow)}`}
                  </Text>
                  {branch.recipeKey && (
                    <Text selectable style={styles.recipeKey}>
                      {branch.recipeKey}
                    </Text>
                  )}
                </View>
              </View>
            ))}
          </ScrollView>
          <TouchableOpacity accessibilityRole="button" style={styles.done} onPress={onClose}>
            <Text style={styles.doneText}>Done</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function stepsBelowText(count: number): string {
  return count === 1
    ? 'One step below it was left out too.'
    : `${count.toLocaleString('en-US')} steps below it were left out too.`;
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
    maxWidth: 560,
    maxHeight: '88%',
    padding: 18,
    gap: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panel,
  },
  title: {color: theme.text, fontSize: 18, fontWeight: '800'},
  subtitle: {color: theme.textDim, fontSize: 12, lineHeight: 17, marginTop: 3},
  scroll: {flexShrink: 1},
  list: {gap: 8},
  branch: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    padding: 11,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panelAlt,
  },
  branchText: {flex: 1, gap: 2},
  itemName: {color: theme.text, fontSize: 13, fontWeight: '700', lineHeight: 18},
  trail: {color: theme.textDim, fontSize: 11, lineHeight: 15},
  reason: {color: theme.text, fontSize: 12, lineHeight: 17, marginTop: 3},
  recipeKey: {color: theme.textDim, fontFamily: 'monospace', fontSize: 10, lineHeight: 14},
  done: {
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    backgroundColor: theme.accent,
  },
  doneText: {color: theme.bg, fontSize: 13, fontWeight: '800'},
});
