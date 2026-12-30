import {recipeExpansionFromSource, recipeExpansionIdentity} from './expansionOwnership.ts';
import type {DeferredRecipeExpansion, ItemTreeNode, SourceTreeNode} from './model.ts';
import {isRecursiveItemNode} from './model.ts';
import {partsOf} from './treeMap.ts';
import {treeTotalIdentity} from './treeTotals.ts';

/** One item, however many places in the tree ask for it. */
export interface IndexedItem {
  /** The same for every place that wants the same item, or any item of the same tag. */
  id: string;
  key: string;
  tag?: string;
  variants: number;
  /** Everywhere in the tree that asks for it, in tree order. */
  places: ItemTreeNode[];
  /** How many the whole tree takes; null when the pack does not say so for one of the places. */
  amount: number | null;
  /** In how many of its places it has a recipe, open there or at another place that stands for it. */
  crafted: number;
}

export interface ItemRelation {
  item: IndexedItem;
  /** In how many places the two meet. */
  places: number;
}

export interface TreeIndex {
  /** Every item of the tree but its root, in tree order. */
  items: IndexedItem[];
  /** The same by their id, its root included. */
  itemsById: ReadonlyMap<string, IndexedItem>;
  nodes: ReadonlyMap<string, ItemTreeNode>;
  parents: ReadonlyMap<string, ItemTreeNode>;
  recipes: number;
  /** The places without a recipe of their own because it is open at another place already. */
  openElsewhere: ReadonlySet<ItemTreeNode>;
  itemOf(node: ItemTreeNode): IndexedItem;
}

/**
 * Looks up any item of the tree, where it is wanted, and what it goes into. `needed` says how many
 * of an item the tree takes, by `treeTotalIdentity`; without it the places are added up, which
 * misses what goes into recipes that are open elsewhere.
 */
export function indexTree(
  root: ItemTreeNode,
  amountFor: (node: ItemTreeNode) => number | null,
  needed: ReadonlyMap<string, number | null> = new Map(),
): TreeIndex {
  const byId = new Map<string, IndexedItem>();
  const nodes = new Map<string, ItemTreeNode>();
  const parents = new Map<string, ItemTreeNode>();
  // A recipe keeps a tool, so the place that wants the most of them settles how many it takes.
  const toolsNeeded = new Map<string, number>();
  const recipeOf = (node: ItemTreeNode, expansion: DeferredRecipeExpansion) =>
    recipeExpansionIdentity(node.key, 'inputs', expansion);
  const openRecipes = new Set<string>();
  const deferred: ItemTreeNode[] = [];
  let recipes = 0;

  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const parts = partsOf(node);
    const recipe = recipeExpansionFromSource(node.source ?? node.collapsedSource);
    nodes.set(node.id, node);
    if (recipe) {
      recipes += 1;
      openRecipes.add(recipeOf(node, recipe));
    } else if (node.deferredRecipeExpansion) {
      deferred.push(node);
    }
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      parents.set(parts[index].id, node);
      stack.push(parts[index]);
    }

    const id = treeTotalIdentity(node);
    let item = byId.get(id);
    if (!item) {
      item = {
        id,
        key: node.key,
        ...(node.tag === undefined ? {} : {tag: node.tag}),
        variants: node.variantCount ?? node.alternatives?.length ?? 1,
        places: [],
        amount: 0,
        crafted: 0,
      };
      byId.set(id, item);
    }
    item.places.push(node);
    if (recipe) item.crafted += 1;
    const amount = amountFor(node);
    if (amount === null) item.amount = null;
    else if (node.nonConsumed) {
      toolsNeeded.set(id, Math.max(toolsNeeded.get(id) ?? 0, amount));
    } else if (item.amount !== null) item.amount += amount;
  }
  for (const [id, amount] of toolsNeeded) {
    const item = byId.get(id)!;
    if (item.amount !== null) item.amount += amount;
  }
  for (const [id, amount] of needed) {
    const item = byId.get(id);
    if (item) item.amount = amount;
  }

  const itemOf = (node: ItemTreeNode) => byId.get(treeTotalIdentity(node))!;
  const openElsewhere = new Set(
    deferred.filter(node => openRecipes.has(recipeOf(node, node.deferredRecipeExpansion!))),
  );
  for (const node of openElsewhere) itemOf(node).crafted += 1;
  const rootItem = itemOf(root);
  return {
    items: [...byId.values()].filter(item => item !== rootItem || item.places.length > 1),
    itemsById: byId,
    nodes,
    parents,
    recipes,
    openElsewhere,
    itemOf,
  };
}

function countRelations(index: TreeIndex, related: Iterable<ItemTreeNode>): ItemRelation[] {
  const relations = new Map<string, ItemRelation>();
  for (const node of related) {
    const item = index.itemOf(node);
    const relation = relations.get(item.id);
    if (relation) relation.places += 1;
    else relations.set(item.id, {item, places: 1});
  }
  return [...relations.values()].sort((left, right) => right.places - left.places);
}

/** What the item is made from, wherever its recipe is open. */
export function madeFrom(index: TreeIndex, item: IndexedItem): ItemRelation[] {
  return countRelations(
    index,
    item.places.flatMap(place => partsOf(place)),
  );
}

/** The different recipes, or drops, an item is obtained with, that of `first` before the others. */
export function sourcesOf({places}: IndexedItem, first?: ItemTreeNode): SourceTreeNode[] {
  const sources = new Map<string, SourceTreeNode>();
  for (const place of first ? [first, ...places] : places) {
    const source = place.source ?? place.collapsedSource;
    if (!source) continue;
    const id = [source.kind, source.ref?.join(':') ?? source.mob?.id ?? source.blockKey].join(' ');
    if (!sources.has(id)) sources.set(id, source);
  }
  return [...sources.values()];
}

/** What asks for the item. */
export function goesInto(index: TreeIndex, item: IndexedItem): ItemRelation[] {
  return countRelations(
    index,
    item.places.flatMap(place => index.parents.get(place.id) ?? []),
  );
}

/**
 * Where to give an item its recipe: a place that has nothing yet, or whose recipe was open at
 * another place that is gone. An item inside its own recipe cannot have one there.
 */
export function placeWithoutSource(
  {openElsewhere}: TreeIndex,
  {places}: IndexedItem,
): ItemTreeNode | undefined {
  return places.find(
    place =>
      !(place.source ?? place.collapsedSource) &&
      !openElsewhere.has(place) &&
      !place.loading &&
      !isRecursiveItemNode(place),
  );
}

/**
 * Which part of an item there still is to get: all of it, or nothing once recipes make it wherever
 * it is wanted.
 */
export function shareToGet(
  item: IndexedItem,
  toGet: ReadonlyMap<string, number | null> = new Map(),
): number {
  if (item.crafted === 0) return 1;
  if (item.crafted === item.places.length) return 0;
  const amount = toGet.get(item.id);
  return amount && item.amount
    ? Math.min(1, amount / item.amount)
    : 1 - item.crafted / item.places.length;
}

/** The way from the root of the tree down to a node, both included. */
export function pathToNode(index: TreeIndex, node: ItemTreeNode): ItemTreeNode[] {
  const path = [node];
  for (let above = index.parents.get(node.id); above; above = index.parents.get(above.id)) {
    path.unshift(above);
  }
  return path;
}
