import React, {useCallback} from 'react';
import {Platform, Pressable, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {DisclosureChevron} from '../components/DisclosureChevron';
import {ItemIcon} from '../components/ItemIcon';
import {useData} from '../data/DataContext';
import {formatIngredientQuantity} from '../data/ingredientQuantities';
import {displayIngredientName} from '../data/ingredientTags';
import {theme} from '../theme';
import {ROOT_SOURCE_ACTIONS_WIDTH, SOURCE_HEADER} from './layout';
import {estimateParallelMachines} from './machineParallels';
import type {ItemTreeNode, SourceTreeNode} from './model';
import {nodeDepthBucket, useNodeActionHandlers, type NodeActionPointer} from './nodeActions';
import {nodeStateStyles, nodeStyles, noSelect} from './nodeStyles';
import {
  ROOT_AMOUNT_STEPPER_HEIGHT,
  RootActionButtons,
  RootAmountStepper,
  type RootNodeActionProps,
} from './RootNodeActions';
import {SourcePreview} from './SourcePreview';
import type {NodeByproductCoverage} from './treeTotals';

/** An expanded item: its name and amount over the recipe, mob or block it comes from. */
export const SourceNodeView = React.memo(function SourceNodeView({
  x,
  y,
  w,
  h,
  item,
  requiredAmount,
  byproductCoverage,
  source,
  isRoot,
  radialRoot,
  focused,
  animateMobs,
  showAmounts,
  rootActions,
  canSwap,
  onCollapse,
  onSwap,
  onInfo,
  onActions,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  item: ItemTreeNode;
  requiredAmount: number | null;
  byproductCoverage?: NodeByproductCoverage;
  source: SourceTreeNode;
  isRoot: boolean;
  radialRoot: boolean;
  focused: boolean;
  animateMobs: boolean;
  showAmounts: boolean;
  rootActions?: RootNodeActionProps;
  canSwap: boolean;
  /** Node-taking, so the parent passes one stable function rather than a closure per render. */
  onCollapse: (node: ItemTreeNode) => void;
  onSwap: (node: ItemTreeNode) => void;
  onInfo: (node: ItemTreeNode) => void;
  onActions: (node: ItemTreeNode, pointer?: NodeActionPointer) => void;
}) {
  const data = useData();
  const catalogItem = data.itemsByKey.get(item.key);
  const concreteName = catalogItem?.n ?? item.key;
  const logicalName = displayIngredientName(
    concreteName,
    item.tag,
    data.descriptor.minecraftVersion,
  );
  const name =
    item.tag && logicalName !== concreteName
      ? `${logicalName} · ${concreteName}`
      : concreteName;
  const amountText = formatIngredientQuantity(item.key, requiredAmount);
  const context =
    source.kind === 'recipe'
      ? source.direction === 'outputs'
        ? `Usage · ${source.catTitle ?? 'Recipe'}`
        : source.catTitle
      : source.kind === 'mob'
        ? 'Mob drop'
        : 'Mining';
  const category = source.ref ? data.categories[source.ref[0]] : undefined;
  const machineEstimate =
    source.kind === 'recipe' && source.recipe && item.productionPlan
      ? estimateParallelMachines(
          source.recipe,
          item.key,
          category?.id,
          item.productionPlan,
        )
      : null;
  const machineKey = category?.catalysts[0];
  const machineName = machineKey
    ? data.itemsByKey.get(machineKey)?.n ?? machineKey
    : 'machine';
  const sourceCardWidth =
    isRoot && rootActions ? w - ROOT_SOURCE_ACTIONS_WIDTH : w;
  const headerCopy = (
    <View style={styles.sourceHeaderCopy}>
      <View style={styles.sourceHeaderPrimaryRow}>
        <Text style={[styles.sourceHeaderName, noSelect]} numberOfLines={1}>
          {name}
        </Text>
        {showAmounts && (
          <Text style={[styles.sourceHeaderAmount, noSelect]} numberOfLines={1}>
            {' '}{amountText}
          </Text>
        )}
        {byproductCoverage && (
          <Text style={[styles.sourceHeaderByproduct, noSelect]} numberOfLines={1}>
            {' · '}
            {showAmounts
              ? `${formatIngredientQuantity(item.key, byproductCoverage.creditedAmount)} byproduct`
              : 'byproduct'}
          </Text>
        )}
        {showAmounts && machineEstimate && (
          <Text style={[styles.sourceHeaderParallel, noSelect]} numberOfLines={1}>
            {' · '}
            {machineEstimate.machines}× {machineName}
          </Text>
        )}
      </View>
      {context && (
        <Text style={[styles.sourceHeaderContext, noSelect]} numberOfLines={1}>
          {context}
        </Text>
      )}
    </View>
  );
  const handleCollapse = useCallback(() => onCollapse(item), [item, onCollapse]);
  const handleActions = useCallback(
    (pointer?: NodeActionPointer) => onActions(item, pointer),
    [item, onActions],
  );
  const handleSwap = useCallback(() => onSwap(item), [item, onSwap]);
  const handleInfo = useCallback(() => onInfo(item), [item, onInfo]);
  const handlers = useNodeActionHandlers(handleCollapse, handleActions);

  return (
    <Pressable
      {...(isRoot ? signalTarget('graph.root-actions.toggle-expanded') : {})}
      {...handlers.contextMenuProps}
      accessibilityRole={isRoot ? 'button' : undefined}
      accessibilityLabel={
        isRoot
          ? `${rootActions ? 'Close' : 'Open'} amount and recipe controls for ${name}`
          : undefined
      }
      onPress={isRoot ? handlers.press : undefined}
      onLongPress={handlers.longPress}
      delayLongPress={450}
      style={[
        nodeStyles.sourceNode,
        {left: x, top: y, width: sourceCardWidth, height: h},
        nodeStateStyles(item, {
          terminal: source.inputs.length === 0,
          byproductCoverage,
          focused,
        }),
        isRoot && !radialRoot && nodeStyles.nodeRoot,
        radialRoot && styles.radialExpandedRootNode,
        isRoot && rootActions &&
          (radialRoot ? styles.radialRootSelected : nodeStyles.rootNodeSelected),
      ]}>
      <Pressable
        {...signalTarget(`graph.node.collapse.${nodeDepthBucket(item)}`)}
        pointerEvents={isRoot ? 'box-none' : 'auto'}
        accessibilityRole={isRoot ? undefined : 'button'}
        onPress={isRoot ? undefined : handlers.press}
        onLongPress={isRoot ? undefined : handlers.longPress}
        delayLongPress={450}
        // The strip is SOURCE_HEADER tall, well under a finger's worth, and it is the only way to
        // collapse an expanded recipe. Extending the touch area leaves the layout alone, and the
        // swap and info buttons inside it keep their own taps.
        hitSlop={Platform.OS === 'web' ? undefined : {top: 8, bottom: 10, left: 8, right: 8}}
        style={styles.sourceHeader}>
        {isRoot ? (
          <View style={styles.rootSourceIconFrame}>
            <ItemIcon item={catalogItem} itemKey={item.key} size={16} />
          </View>
        ) : (
          <ItemIcon item={catalogItem} itemKey={item.key} size={16} />
        )}
        {headerCopy}
        {canSwap && (
          <TouchableOpacity
            {...signalTarget(`graph.node.swap.${nodeDepthBucket(item)}`)}
            onPress={handleSwap}
            hitSlop={6}
            style={styles.headerBtn}>
            <Text style={[nodeStyles.smallBtnText, noSelect]}>⇄</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity
          {...signalTarget(`graph.node.info.${nodeDepthBucket(item)}`)}
          onPress={handleInfo}
          hitSlop={6}
          style={styles.headerBtn}>
          <Text style={[nodeStyles.smallBtnText, noSelect]}>ⓘ</Text>
        </TouchableOpacity>
        <DisclosureChevron expanded color={theme.textDim} size={14} />
      </Pressable>

      <SourcePreview source={source} name={name} animateMobs={animateMobs} />
      {isRoot && rootActions && (
        <>
          <View
            style={[
              styles.rootSourceAmountStepper,
              {top: Math.max(0, (h - ROOT_AMOUNT_STEPPER_HEIGHT) / 2)},
            ]}>
            <RootAmountStepper {...rootActions} />
          </View>
          <View style={styles.rootSourceActionButtons}>
            <RootActionButtons {...rootActions} />
          </View>
        </>
      )}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  radialExpandedRootNode: {
    backgroundColor: theme.radialRootPanel,
    borderColor: theme.radialRoot,
    borderWidth: 1,
    borderRadius: 22,
  },
  radialRootSelected: {borderWidth: 3},
  rootSourceIconFrame: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sourceHeader: {
    height: SOURCE_HEADER - 5,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    marginBottom: 3,
  },
  sourceHeaderCopy: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  sourceHeaderPrimaryRow: {
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    overflow: 'hidden',
  },
  sourceHeaderName: {
    minWidth: 0,
    flexShrink: 1,
    color: theme.text,
    fontSize: 11,
    fontWeight: '600',
  },
  sourceHeaderAmount: {
    flexShrink: 0,
    color: theme.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  sourceHeaderContext: {
    minWidth: 0,
    color: theme.textDim,
    fontSize: 9,
    lineHeight: 10,
    fontWeight: '400',
  },
  sourceHeaderByproduct: {
    flexShrink: 1,
    color: theme.accentAlt,
    fontSize: 11,
    fontWeight: '600',
  },
  sourceHeaderParallel: {
    flexShrink: 1,
    color: theme.warn,
    fontSize: 11,
    fontWeight: '700',
  },
  headerBtn: {paddingHorizontal: 2},
  rootSourceAmountStepper: {
    position: 'absolute',
    right: -40,
  },
  rootSourceActionButtons: {
    position: 'absolute',
    left: 6,
    right: 6,
    bottom: 6,
  },
});
