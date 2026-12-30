import type {Bubble} from './bubbleField.ts';
import type {ItemTreeNode} from './model.ts';
import {heatAmount, tileSizeFor} from './treeMapHeat.ts';
import type {IndexedItem, TreeIndex} from './treeMapIndex.ts';

/** One item of the tree as a bubble. */
export interface ItemBubble extends Bubble {
  item: IndexedItem;
}

/** Two items one of which is made from the other. */
export interface BubbleLink {
  /** The item that asks for it, and the one asked for. */
  into: string;
  from: string;
}

export interface BubbleMap {
  /** The tree's own item first, then the others by how many steps they are away from it. */
  bubbles: readonly ItemBubble[];
  links: readonly BubbleLink[];
}

/** The tree's own item is needed once, but it is what the whole map is about. */
const GOAL_SHARE = 0.2;

const depthOf = (node: ItemTreeNode) => node.ancestors.length;

/** Every item of the tree as one bubble, as large as the amount the whole tree takes. */
export function bubbleMapOf(index: TreeIndex, root: ItemTreeNode): BubbleMap {
  const goal = index.itemOf(root);
  const nearest = [goal, ...index.items.filter(item => item !== goal)]
    .map(item => ({
      item,
      amount: heatAmount(item.key, item.amount),
      place: item.places.reduce((nearer, place) =>
        depthOf(place) < depthOf(nearer) ? place : nearer,
      ),
    }))
    .sort((left, right) => depthOf(left.place) - depthOf(right.place));

  const sizeFor = tileSizeFor(nearest.flatMap(({amount}) => amount ?? []));
  const largest = nearest.reduce((most, {amount}) => Math.max(most, sizeFor(amount)), 0);
  const bubbles = nearest.map(({item, amount, place}) => {
    const parent = index.parents.get(place.id);
    const size = sizeFor(amount);
    return {
      id: item.id,
      item,
      size: item === goal ? Math.max(size, largest * GOAL_SHARE) : size,
      ...(parent ? {from: index.itemOf(parent).id} : {}),
    };
  });

  const links = new Map<string, BubbleLink>();
  for (const [placeId, parent] of index.parents) {
    const from = index.itemOf(index.nodes.get(placeId)!).id;
    const into = index.itemOf(parent).id;
    if (from !== into) links.set(`${into}\n${from}`, {into, from});
  }
  return {bubbles, links: [...links.values()]};
}
