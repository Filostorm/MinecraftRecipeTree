import type {ItemTreeNode} from './model.ts';

/** A place on the map. */
export interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What an item is made from, also while its branch is folded away in the tree. */
export function partsOf(node: ItemTreeNode): readonly ItemTreeNode[] {
  return (node.source ?? node.collapsedSource)?.inputs ?? [];
}

/** What there is to get for an item: everything below it with nothing below that. */
export function endsOf(node: ItemTreeNode): ItemTreeNode[] {
  const ends: ItemTreeNode[] = [];
  const stack = [node];
  while (stack.length > 0) {
    const next = stack.pop()!;
    const parts = partsOf(next);
    if (parts.length === 0) ends.push(next);
    for (let index = parts.length - 1; index >= 0; index -= 1) stack.push(parts[index]);
  }
  return ends;
}
