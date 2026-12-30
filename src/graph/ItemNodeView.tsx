import React, {useCallback} from 'react';
import {Pressable, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {ItemIcon} from '../components/ItemIcon';
import {useData} from '../data/DataContext';
import {
  formatIngredientQuantity,
  shouldShowIngredientQuantity,
} from '../data/ingredientQuantities';
import {displayIngredientName} from '../data/ingredientTags';
import {theme} from '../theme';
import {ITEM_H, ITEM_W} from './layout';
import {isRecursiveItemNode, type ItemTreeNode} from './model';
import {nodeDepthBucket, useNodeActionHandlers, type NodeActionPointer} from './nodeActions';
import {describeItemNode, itemTapAction, shortChance} from './nodeDescription';
import {nodeStateStyles, nodeStyles, noSelect} from './nodeStyles';
import {AttachedRootActions, type RootNodeActionProps} from './RootNodeActions';
import type {NodeByproductCoverage} from './treeTotals';

/** An item that is not expanded: its icon, name and amount. */
export const ItemNodeView = React.memo(function ItemNodeView({
  x,
  y,
  node,
  requiredAmount,
  byproductCoverage,
  isRoot,
  expandable,
  collapsedBranch,
  deferredDuplicate,
  terminalLabel,
  showAmounts,
  rootActions,
  onTap,
  onInfo,
  onActions,
}: {
  x: number;
  y: number;
  node: ItemTreeNode;
  requiredAmount: number | null;
  byproductCoverage?: NodeByproductCoverage;
  isRoot: boolean;
  expandable: boolean;
  /** Not expanded, but a remembered recipe means there is a tree folded under it. */
  collapsedBranch: boolean;
  deferredDuplicate: boolean;
  terminalLabel: string;
  showAmounts: boolean;
  rootActions?: RootNodeActionProps;
  /** Node-taking, so the parent passes one stable function rather than a closure per render. */
  onTap: (node: ItemTreeNode) => void;
  onInfo: (node: ItemTreeNode) => void;
  onActions: (node: ItemTreeNode, pointer?: NodeActionPointer) => void;
}) {
  const data = useData();
  const item = data.itemsByKey.get(node.key);
  const name = displayIngredientName(
    item?.n ?? node.key,
    node.tag,
    data.descriptor.minecraftVersion,
  );
  const glyph = node.loading
    ? '…'
    : byproductCoverage?.remainingAmount === 0
      ? '↗'
      : deferredDuplicate
        ? '⇥'
        : expandable
          ? '▸'
          : '·';
  const byproductText = byproductCoverage
    ? describeByproduct(node.key, byproductCoverage, showAmounts)
    : '';
  const handleTap = useCallback(() => onTap(node), [node, onTap]);
  const handleActions = useCallback(
    (pointer?: NodeActionPointer) => onActions(node, pointer),
    [node, onActions],
  );
  const handleInfo = useCallback(() => onInfo(node), [node, onInfo]);
  const handlers = useNodeActionHandlers(handleTap, handleActions);
  return (
    <>
      <Pressable
        {...signalTarget(`graph.node.expand.${nodeDepthBucket(node)}`)}
        {...handlers.contextMenuProps}
        onPress={handlers.press}
        onLongPress={handlers.longPress}
        delayLongPress={450}
        accessibilityRole="button"
        accessibilityLabel={describeItemNode(
          node,
          {
            name,
            requiredAmount,
            byproductCoverage,
            terminalLabel: expandable ? null : terminalLabel,
            deferredDuplicate,
          },
          [itemTapAction({isRoot, canChoose: expandable && !deferredDuplicate, byproductCoverage})],
        )}
        style={[
          nodeStyles.itemNode,
          {left: x, top: y, width: ITEM_W, height: ITEM_H},
          nodeStateStyles(node, {
            terminal: !expandable,
            byproductCoverage,
            collapsedBranch,
            deferredDuplicate,
          }),
          isRoot && nodeStyles.nodeRoot,
          isRoot && rootActions && nodeStyles.rootNodeSelected,
        ]}>
        {isRoot ? (
          <View style={styles.rootItemIconFrame}>
            <ItemIcon item={item} itemKey={node.key} size={32} />
          </View>
        ) : (
          <ItemIcon item={item} itemKey={node.key} size={32} />
        )}
        <View style={{flex: 1, marginLeft: 7}}>
          <Text style={[styles.itemNodeName, noSelect]} numberOfLines={2}>
            {name}
          </Text>
          <Text style={[styles.itemNodeSub, noSelect]} numberOfLines={1}>
            {glyph}
            {showAmounts && shouldShowIngredientQuantity(node.key, requiredAmount)
              ? `  ${formatIngredientQuantity(node.key, requiredAmount)}`
              : ''}
            {isRecursiveItemNode(node) ? '  ↻' : ''}
            {node.retentionMode === 'durability'
              ? `  tool · ${String(node.retentionUses ?? '?')} uses`
              : node.nonConsumed
                ? '  tool/catalyst'
                : ''}
            {node.consumptionProbability !== undefined
              ? `  ${shortChance(node.consumptionProbability)} consume`
              : ''}
            {node.productionProbability !== undefined
              ? `  ${shortChance(node.productionProbability)} produce`
              : ''}
            {byproductText}
          </Text>
        </View>
        <TouchableOpacity
          {...signalTarget(`graph.node.info.${nodeDepthBucket(node)}`)}
          onPress={handleInfo}
          style={styles.infoBtn}
          hitSlop={6}>
          <Text style={[nodeStyles.smallBtnText, noSelect]}>ⓘ</Text>
        </TouchableOpacity>
      </Pressable>
      {isRoot && rootActions && (
        <AttachedRootActions
          actions={rootActions}
          nodeX={x}
          nodeY={y}
          nodeWidth={ITEM_W}
          nodeHeight={ITEM_H}
          buttonWidth={ITEM_W}
        />
      )}
    </>
  );
});

function describeByproduct(
  itemKey: string,
  {creditedAmount, remainingAmount}: NodeByproductCoverage,
  showAmounts: boolean,
): string {
  if (!showAmounts) return remainingAmount === 0 ? '  ✓ byproduct' : '  byproduct';
  const credited = `${formatIngredientQuantity(itemKey, creditedAmount)} byproduct`;
  return remainingAmount === 0
    ? `  ✓ ${credited}`
    : `  ${formatIngredientQuantity(itemKey, remainingAmount)} needed · ${credited}`;
}

const styles = StyleSheet.create({
  rootItemIconFrame: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemNodeName: {color: theme.text, fontSize: 11, lineHeight: 14},
  itemNodeSub: {color: theme.textDim, fontSize: 10, marginTop: 2},
  infoBtn: {paddingLeft: 4},
});
