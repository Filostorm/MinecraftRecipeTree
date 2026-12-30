import {Platform, StyleSheet} from 'react-native';
import {theme} from '../theme';
import {COMPACT_ITEM_SIZE} from './layout';
import {isRecursiveItemNode, type ItemTreeNode} from './model';
import {RADIAL_ITEM_SIZE} from './radialLayout';
import type {NodeByproductCoverage} from './treeTotals';

/** Dragging the canvas must never start a text selection (web). */
export const noSelect = Platform.OS === 'web' ? ({userSelect: 'none'} as unknown as object) : null;

/** The boxes nodes are drawn as, and what each state of a node changes about its box. */
export const nodeStyles = StyleSheet.create({
  itemNode: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: theme.panel,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 9,
    paddingHorizontal: 8,
  },
  compactItemNode: {
    position: 'absolute',
    width: COMPACT_ITEM_SIZE,
    height: COMPACT_ITEM_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.panel,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 9,
  },
  compactBranchNode: {
    borderColor: theme.accent,
    borderWidth: 2,
    borderRadius: COMPACT_ITEM_SIZE / 2,
  },
  radialItemNode: {
    position: 'absolute',
    width: RADIAL_ITEM_SIZE,
    height: RADIAL_ITEM_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: theme.panel,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: RADIAL_ITEM_SIZE / 2,
  },
  sourceNode: {
    position: 'absolute',
    backgroundColor: theme.panelAlt,
    borderColor: theme.borderLight,
    borderWidth: 1,
    borderRadius: 9,
    padding: 5,
  },
  nodeRoot: {
    borderColor: theme.radialRoot,
    borderWidth: 1,
    backgroundColor: theme.radialRootPanel,
  },
  nodeReusableItem: {
    borderColor: theme.transfer,
    borderStyle: 'dashed',
    backgroundColor: theme.transferPanel,
  },
  nodeDurabilityTool: {
    borderColor: theme.warn,
    borderStyle: 'dashed',
    backgroundColor: theme.warnPanel,
  },
  /** Has a remembered recipe but is not expanded: something is folded away under it. */
  nodeCollapsedBranch: {
    borderColor: theme.accent,
    borderWidth: 2,
    borderStyle: 'dashed',
    backgroundColor: theme.panelAlt,
  },
  nodeCyclic: {borderColor: theme.warn},
  nodeTerminal: {borderColor: theme.textDim, borderWidth: 2},
  nodeByproductComplete: {
    borderColor: theme.accentAlt,
    borderWidth: 2,
  },
  nodeByproductPartial: {
    borderColor: theme.accentAlt,
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  nodeByproductTarget: {
    borderColor: theme.accentAlt,
    borderWidth: 3,
  },
  nodeDeferredRecipe: {
    borderColor: theme.transfer,
    borderWidth: 2,
    borderStyle: 'dotted',
  },
  nodeLoading: {opacity: 0.55},
  rootNodeSelected: {borderWidth: 2},
  smallBtnText: {color: theme.textDim, fontSize: 12},
});

export interface NodeState {
  /** Nothing makes this item, so it is the end of its branch. */
  terminal?: boolean;
  byproductCoverage?: NodeByproductCoverage;
  /** Someone just followed a byproduct back to this recipe. */
  focused?: boolean;
  /** Not expanded, but a remembered recipe means there is a tree folded under it. */
  collapsedBranch?: boolean;
  /** Its recipe is expanded somewhere else in the tree. */
  deferredDuplicate?: boolean;
}

/** How a node's box shows its state, the same in every layout. Later styles win. */
export function nodeStateStyles(
  node: ItemTreeNode,
  {terminal, byproductCoverage, focused, collapsedBranch, deferredDuplicate}: NodeState,
) {
  const recursive = isRecursiveItemNode(node);
  const stillNeeded = byproductCoverage?.remainingAmount;
  return [
    node.retentionMode === 'durability'
      ? nodeStyles.nodeDurabilityTool
      : node.nonConsumed && nodeStyles.nodeReusableItem,
    recursive && nodeStyles.nodeCyclic,
    terminal && !recursive && nodeStyles.nodeTerminal,
    stillNeeded === 0 && nodeStyles.nodeByproductComplete,
    stillNeeded !== undefined && stillNeeded > 0 && nodeStyles.nodeByproductPartial,
    focused && nodeStyles.nodeByproductTarget,
    collapsedBranch && nodeStyles.nodeCollapsedBranch,
    deferredDuplicate && nodeStyles.nodeDeferredRecipe,
  ];
}
