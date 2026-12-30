import {isAspectSource} from '../data/aspectSources.ts';
import type {StoredGraphSelection} from './graphSession';
import {isRecursiveItemNode} from './model.ts';
import type {ItemTreeNode} from './model.ts';

/** A place in a saved or shared tree, however its choice is written down. */
export type TreeSelection = Pick<
  StoredGraphSelection,
  'path' | 'itemKey' | 'deferred' | 'collapsed'
>;

export interface SkippedSelection<Selection> {
  selection: Selection;
  /** Its own choice is gone, its parent was not rebuilt, or its place was already taken. */
  reason: 'unavailable' | 'dependent' | 'duplicate';
  /** Says what is wrong in words that are shown below the name of the item. */
  error?: unknown;
}

/**
 * Build a tree back from its root: `restore` gives each node in turn the choice that was made for
 * it, or throws when the pack no longer has it.
 *
 * A choice that is gone takes the branch under it along, and nothing else.
 */
export function rebuildTree<Selection extends TreeSelection>(
  root: ItemTreeNode,
  selections: readonly Selection[],
  restore: (node: ItemTreeNode, selection: Selection) => void,
): {restored: Selection[]; skipped: SkippedSelection<Selection>[]} {
  const restored: Selection[] = [];
  const skipped: SkippedSelection<Selection>[] = [];
  const seenPaths = new Set<string>();
  const expandedNodes = new Map<string, ItemTreeNode>();
  const collapsedNodes: ItemTreeNode[] = [];

  for (const selection of selections) {
    const path = selection.path.join('.');
    if (seenPaths.has(path)) {
      skipped.push({selection, reason: 'duplicate'});
      continue;
    }
    seenPaths.add(path);
    const isRoot = selection.path.length === 0;
    const parent = isRoot ? null : expandedNodes.get(selection.path.slice(0, -1).join('.'));
    if (parent === undefined) {
      skipped.push({selection, reason: 'dependent'});
      continue;
    }
    try {
      const node = parent ? childForSelection(parent, selection) : root;
      if (node.key !== selection.itemKey) {
        throw new Error('This is not the item the tree starts with.');
      }
      if (isRecursiveItemNode(node)) {
        throw new Error('This item is already being made further up this branch.');
      }
      restore(node, selection);
      if (!selection.deferred) expandedNodes.set(path, node);
      if (selection.collapsed) collapsedNodes.push(node);
      restored.push(selection);
    } catch (error) {
      skipped.push({selection, reason: 'unavailable', error});
    }
  }
  // Folded last, because everything inside a folded branch is rebuilt too.
  for (const node of collapsedNodes) {
    node.collapsedSource = node.source;
    node.source = undefined;
  }
  return {restored, skipped};
}

function childForSelection(parent: ItemTreeNode, selection: TreeSelection): ItemTreeNode {
  const children = parent.source?.inputs ?? [];
  const index = selection.path[selection.path.length - 1];
  const child = children[index];
  if (child?.key === selection.itemKey) return child;
  // Positions move when a recipe stops listing an input it never consumed.
  const matches = children.filter(candidate => candidate.key === selection.itemKey);
  if (matches.length === 1) return matches[0];
  if (isAspectSource(parent.source?.recipe, selection.itemKey)) {
    throw new Error('One item is enough for an aspect, and this tree now uses another one.');
  }
  throw new Error('The recipe above it no longer has one clear place for this item.');
}
