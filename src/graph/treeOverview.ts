import type {ThemeColor} from '../theme.ts';
import {SOURCE_HEADER, type LaidNode} from './layout.ts';
import {isRecursiveItemNode} from './model.ts';
import type {GraphTransform} from './panGesture.ts';
import type {NodeState} from './nodeStyles.ts';

/** How far beyond the screen the overview is drawn, so that it can be dragged without a repaint. */
export const OVERVIEW_MARGIN = 240;
/** Tapping this close to something small still counts as tapping it, in pixels of the screen. */
const REACH = 7;
/** The top of a recipe closes it. However small that has become, this much of it can be tapped. */
const SMALLEST_HEADER = 12;

export interface NodeBox {
  fill: ThemeColor;
  border: ThemeColor;
  borderWidth: number;
  dash?: 'dashed' | 'dotted';
  /** The corners, or a circle when it is half the side. */
  radius: number;
}

/** The box of a node as `nodeStyles` has it, for a canvas that has no use for those styles. */
export function nodeBox({item, kind, w, radial, compactBranch}: LaidNode, state: NodeState): NodeBox {
  const isCard = kind === 'source' && !radial && !compactBranch;
  const box: NodeBox = {
    fill: isCard ? 'panelAlt' : 'panel',
    border: isCard ? 'borderLight' : 'border',
    borderWidth: 1,
    radius: radial || compactBranch ? w / 2 : 9,
  };
  const change = (changes: Partial<NodeBox>) => Object.assign(box, changes);
  if (compactBranch) change({border: 'accent', borderWidth: 2});
  if (item.retentionMode === 'durability') {
    change({border: 'warn', dash: 'dashed', fill: 'warnPanel'});
  } else if (item.nonConsumed) {
    change({border: 'transfer', dash: 'dashed', fill: 'transferPanel'});
  }
  if (isRecursiveItemNode(item)) change({border: 'warn'});
  else if (state.terminal) change({border: 'textDim', borderWidth: 2});
  const stillNeeded = state.byproductCoverage?.remainingAmount;
  if (stillNeeded !== undefined && stillNeeded !== null) {
    change({border: 'accentAlt', borderWidth: 2, ...(stillNeeded > 0 ? {dash: 'dashed'} : {})});
  }
  if (state.focused) change({border: 'accentAlt', borderWidth: 3});
  if (state.collapsedBranch) {
    change({border: 'accent', borderWidth: 2, dash: 'dashed', fill: 'panelAlt'});
  }
  if (state.deferredDuplicate) change({border: 'transfer', borderWidth: 2, dash: 'dotted'});
  return box;
}

/** The node at a point of the graph, or the closest one that a fingertip there could mean. */
export function overviewNodeAt(
  nodes: readonly LaidNode[],
  x: number,
  y: number,
  scale: number,
): LaidNode | null {
  let closest: LaidNode | null = null;
  let shortest = REACH / scale;
  for (const node of nodes) {
    const away = Math.hypot(
      Math.max(node.x - x, 0, x - node.x - node.w),
      Math.max(node.y - y, 0, y - node.y - node.h),
    );
    if (away === 0) return node;
    if (away < shortest) {
      shortest = away;
      closest = node;
    }
  }
  return closest;
}

export function isOnHeader(node: LaidNode, y: number, scale: number): boolean {
  return y - node.y <= Math.max(SOURCE_HEADER, SMALLEST_HEADER / scale);
}

/** Whether what was drawn for one view of the graph still fills the screen, and sharply enough. */
export function stillCovers(
  drawn: GraphTransform,
  next: GraphTransform,
  viewport: {w: number; h: number},
  margin = OVERVIEW_MARGIN,
): boolean {
  const grown = next.scale / drawn.scale;
  if (grown > 1.6 || grown < 0.6) return false;
  const covers = (from: number, to: number, length: number) => {
    const start = to - grown * (from + margin);
    return start <= 0 && start + grown * (length + 2 * margin) >= length;
  };
  return covers(drawn.x, next.x, viewport.w) && covers(drawn.y, next.y, viewport.h);
}
