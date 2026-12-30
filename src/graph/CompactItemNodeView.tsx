import React, {useEffect, useRef} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {ItemIcon} from '../components/ItemIcon';
import {RADIAL_ROOT_ITEM_ICON_SIZE} from '../components/itemIconSizing';
import {useData} from '../data/DataContext';
import {formatIngredientQuantity} from '../data/ingredientQuantities';
import {displayIngredientName} from '../data/ingredientTags';
import {theme} from '../theme';
import {
  COMPACT_ITEM_SIZE,
  COMPACT_LABEL_WIDTH,
  COMPACT_ROOT_DIAMOND_SIZE,
  COMPACT_ROOT_LABEL_GAP,
  COMPACT_ROOT_SIZE,
  ROOT_ATTACHED_ACTIONS_WIDTH,
} from './layout';
import type {ItemTreeNode} from './model';
import {nodeDepthBucket, useNodeActionHandlers, type NodeActionPointer} from './nodeActions';
import {describeItemNode, itemTapAction} from './nodeDescription';
import {nodeStateStyles, nodeStyles, noSelect} from './nodeStyles';
import {RADIAL_ROOT_DIAMOND_SIZE, RADIAL_ROOT_SIZE} from './radialLayout';
import {AttachedRootActions, type RootNodeActionProps} from './RootNodeActions';
import type {NodeByproductCoverage} from './treeTotals';

/** An item as an icon with its name underneath: compact mode, and items in the radial layout. */
export const CompactItemNodeView = React.memo(function CompactItemNodeView({
  x,
  y,
  node,
  radialTap,
  requiredAmount,
  byproductCoverage,
  isRoot,
  selectable,
  terminal,
  terminalLabel,
  radial = false,
  radialRoot = false,
  branchLabel = false,
  showLabel,
  showAmounts,
  collapsedBranch,
  deferredDuplicate,
  rootActions,
  onChangeRecipe,
  onTap,
  onActions,
}: {
  x: number;
  y: number;
  node: ItemTreeNode;
  requiredAmount: number | null;
  byproductCoverage?: NodeByproductCoverage;
  isRoot: boolean;
  selectable: boolean;
  terminal: boolean;
  terminalLabel: string;
  radial?: boolean;
  radialRoot?: boolean;
  branchLabel?: boolean;
  showLabel: boolean;
  showAmounts: boolean;
  /** Not expanded, but a remembered recipe means there is a tree folded under it. */
  collapsedBranch: boolean;
  deferredDuplicate: boolean;
  rootActions?: RootNodeActionProps;
  onChangeRecipe?: (node: ItemTreeNode) => void;
  /** True for a radial collapsed ingredient, which taps straight through to expanding. */
  radialTap?: boolean;
  /** Node-taking, so the parent passes one stable function rather than a closure per render. */
  onTap: (node: ItemTreeNode, radial?: boolean) => void;
  onActions: (node: ItemTreeNode, pointer?: NodeActionPointer) => void;
}) {
  const data = useData();
  const item = data.itemsByKey.get(node.key);
  const name = displayIngredientName(
    item?.n ?? node.key,
    node.tag,
    data.descriptor.minecraftVersion,
  );
  const amount = formatIngredientQuantity(
    node.key,
    byproductCoverage?.remainingAmount ?? requiredAmount,
  );
  const countBadgeText = byproductCoverage?.remainingAmount === 0 ? '✓' : amount;
  const showCountBadge = countBadgeText === '✓' || showAmounts;
  const pendingTapRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (pendingTapRef.current) clearTimeout(pendingTapRef.current);
    },
    [],
  );
  const clearPendingTap = () => {
    if (!pendingTapRef.current) return;
    clearTimeout(pendingTapRef.current);
    pendingTapRef.current = null;
  };
  const handleTap = () => {
    if (!selectable || node.loading) return;
    if (!onChangeRecipe) {
      onTap(node, radialTap);
      return;
    }
    if (pendingTapRef.current) {
      clearPendingTap();
      onChangeRecipe(node);
      return;
    }
    pendingTapRef.current = setTimeout(() => {
      pendingTapRef.current = null;
      onTap(node, radialTap);
    }, 280);
  };
  const handlers = useNodeActionHandlers(handleTap, pointer => {
    clearPendingTap();
    onActions(node, pointer);
  });
  return (
    <>
      <Pressable
        {...signalTarget(`graph.node.expand.${nodeDepthBucket(node)}`)}
        {...handlers.contextMenuProps}
        accessibilityRole={selectable ? 'button' : undefined}
        accessibilityLabel={describeItemNode(
          node,
          {
            name,
            requiredAmount,
            byproductCoverage,
            terminalLabel: terminal ? terminalLabel : null,
            deferredDuplicate,
          },
          [
            itemTapAction({
              isRoot,
              canChoose: selectable && !deferredDuplicate,
              byproductCoverage,
            }),
            onChangeRecipe ? 'double tap to change recipe' : null,
            'long press or right click for node options',
          ],
        )}
        disabled={!selectable || node.loading}
        focusable
        onPress={handlers.press}
        onLongPress={handlers.longPress}
        delayLongPress={450}
        style={[
          radial ? nodeStyles.radialItemNode : nodeStyles.compactItemNode,
          branchLabel && nodeStyles.compactBranchNode,
          {left: x, top: y},
          nodeStateStyles(node, {terminal, byproductCoverage, collapsedBranch, deferredDuplicate}),
          node.loading && nodeStyles.nodeLoading,
          isRoot && !radialRoot && styles.compactRootNode,
          radialRoot && styles.radialRootNode,
        ]}>
        {isRoot && (
          <View
            pointerEvents="none"
            style={[
              radialRoot ? styles.radialRootDiamond : styles.compactRootDiamond,
              rootActions && styles.rootDiamondSelected,
            ]}
          />
        )}
        <ItemIcon
          item={item}
          itemKey={node.key}
          size={radialRoot ? RADIAL_ROOT_ITEM_ICON_SIZE : 32}
        />
        {showCountBadge && (
          <View
            style={[
              styles.compactCountBadge,
              isRoot && !radialRoot && styles.compactRootCountBadge,
              radialRoot && styles.radialRootCountBadge,
              byproductCoverage && styles.compactByproductCountBadge,
            ]}>
            <Text
              style={[
                styles.compactCountText,
                byproductCoverage && styles.compactByproductCountText,
                noSelect,
              ]}>
              {countBadgeText}
            </Text>
          </View>
        )}
        {showLabel && (
          <View
            pointerEvents="none"
            style={[
              styles.compactBranchLabel,
              isRoot && !radialRoot && styles.compactRootBranchLabel,
              radialRoot && styles.radialRootBranchLabel,
            ]}>
            <Text style={[styles.compactBranchLabelText, noSelect]} numberOfLines={1}>
              {name}
            </Text>
          </View>
        )}
      </Pressable>
      {isRoot && rootActions && (
        <AttachedRootActions
          actions={rootActions}
          nodeX={x}
          nodeY={y}
          nodeWidth={radialRoot ? RADIAL_ROOT_SIZE : COMPACT_ROOT_SIZE}
          nodeHeight={radialRoot ? RADIAL_ROOT_SIZE : COMPACT_ROOT_SIZE}
          buttonWidth={ROOT_ATTACHED_ACTIONS_WIDTH}
        />
      )}
    </>
  );
});

const styles = StyleSheet.create({
  compactRootNode: {
    width: COMPACT_ROOT_SIZE,
    height: COMPACT_ROOT_SIZE,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  radialRootNode: {
    width: RADIAL_ROOT_SIZE,
    height: RADIAL_ROOT_SIZE,
    borderWidth: 0,
    borderRadius: 0,
    backgroundColor: 'transparent',
  },
  radialRootDiamond: {
    position: 'absolute',
    width: RADIAL_ROOT_DIAMOND_SIZE,
    height: RADIAL_ROOT_DIAMOND_SIZE,
    borderRadius: 17,
    borderColor: theme.radialRoot,
    borderWidth: 1,
    backgroundColor: theme.radialRootPanel,
    transform: [{rotate: '45deg'}],
  },
  compactRootDiamond: {
    position: 'absolute',
    width: COMPACT_ROOT_DIAMOND_SIZE,
    height: COMPACT_ROOT_DIAMOND_SIZE,
    borderRadius: 12,
    borderColor: theme.radialRoot,
    borderWidth: 1,
    backgroundColor: theme.radialRootPanel,
    transform: [{rotate: '45deg'}],
  },
  rootDiamondSelected: {borderWidth: 3},
  compactBranchLabel: {
    position: 'absolute',
    top: COMPACT_ITEM_SIZE + 4,
    left: -(COMPACT_LABEL_WIDTH - COMPACT_ITEM_SIZE) / 2,
    width: COMPACT_LABEL_WIDTH,
    alignItems: 'center',
  },
  compactBranchLabelText: {
    color: theme.textDim,
    fontSize: 9,
    lineHeight: 12,
    fontWeight: '600',
    textAlign: 'center',
  },
  compactRootBranchLabel: {
    top: COMPACT_ROOT_SIZE + COMPACT_ROOT_LABEL_GAP,
    left: -(COMPACT_LABEL_WIDTH - COMPACT_ROOT_SIZE) / 2,
  },
  radialRootBranchLabel: {
    top: RADIAL_ROOT_SIZE + COMPACT_ROOT_LABEL_GAP,
    left: -(COMPACT_LABEL_WIDTH - RADIAL_ROOT_SIZE) / 2,
  },
  compactCountBadge: {
    position: 'absolute',
    right: 2,
    bottom: 2,
    minWidth: 19,
    height: 16,
    paddingHorizontal: 3,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 5,
    backgroundColor: theme.bg,
  },
  compactCountText: {color: theme.text, fontSize: 9, fontWeight: '700'},
  compactRootCountBadge: {
    right: 8,
    bottom: 8,
  },
  radialRootCountBadge: {
    right: 18,
    bottom: 18,
  },
  compactByproductCountBadge: {
    borderColor: theme.accentAlt,
    borderWidth: 1,
    backgroundColor: theme.accentAltPanel,
  },
  compactByproductCountText: {color: theme.accentAlt},
});
