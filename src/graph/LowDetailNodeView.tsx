import React, {useCallback} from 'react';
import {Pressable, StyleSheet} from 'react-native';
import {ItemIcon} from '../components/ItemIcon';
import {theme} from '../theme';
import type {ItemTreeNode} from './model';
import {useNodeActionHandlers, type NodeActionPointer} from './nodeActions';

/** A node of a dense tree seen from far away on a phone: just its icon on a chip. */
export const LowDetailNodeView = React.memo(function LowDetailNodeView({
  x,
  y,
  w,
  h,
  node,
  expanded,
  onTap,
  onActions,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  node: ItemTreeNode;
  expanded: boolean;
  onTap: (node: ItemTreeNode) => void;
  onActions: (node: ItemTreeNode, pointer?: NodeActionPointer) => void;
}) {
  const handleTap = useCallback(() => onTap(node), [node, onTap]);
  const handleActions = useCallback(
    (pointer?: NodeActionPointer) => onActions(node, pointer),
    [node, onActions],
  );
  const handlers = useNodeActionHandlers(handleTap, handleActions);
  // The layout box is 172 by 58 for an item, which at this zoom is a wide empty rectangle with a
  // small icon adrift in it. A square chip on the same centre keeps the edges meeting where they
  // did, and the icon fills it rather than floating inside it.
  const chip = Math.max(16, Math.min(w, h));
  return (
    <Pressable
      {...handlers.contextMenuProps}
      accessibilityRole="button"
      accessibilityLabel="Recipe graph node; zoom in for details"
      onPress={handlers.press}
      onLongPress={handlers.longPress}
      delayLongPress={450}
      style={[
        styles.lowDetailNode,
        expanded && styles.lowDetailSourceNode,
        node.id === 'root' && styles.lowDetailRootNode,
        {
          left: x + (w - chip) / 2,
          top: y + (h - chip) / 2,
          width: chip,
          height: chip,
        },
      ]}
    >
      <ItemIcon itemKey={node.key} size={chip} />
    </Pressable>
  );
});

const styles = StyleSheet.create({
  lowDetailNode: {
    position: 'absolute',
    minWidth: 16,
    minHeight: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: theme.borderLight,
    borderRadius: 8,
    backgroundColor: theme.panel,
    opacity: 0.78,
  },
  lowDetailSourceNode: {
    borderColor: theme.accent,
    backgroundColor: theme.panelAlt,
  },
  lowDetailRootNode: {
    borderColor: theme.radialRoot,
    borderWidth: 4,
    opacity: 1,
  },
});
