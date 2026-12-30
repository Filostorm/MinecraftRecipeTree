import {useCallback, useMemo} from 'react';
import {useData} from '../data/DataContext';
import {formatFullQuantity, formatIngredientQuantity} from '../data/ingredientQuantities';
import {displayIngredientName} from '../data/ingredientTags';
import {projecteEmcIconItemKey} from '../data/projecteEmc';
import {useThemePreference} from '../ui/themePreference';
import {useCatalystItems} from './catalystItems';
import type {GraphDirection} from './direction';
import type {ItemTreeNode} from './model';
import {resourceCompletionIdentity} from './resourceIdentity';
import {
  branchProgress,
  gatherableNodeIdsUnder,
  outlineAmount,
  type BranchProgress,
} from './resourceOutline';
import {useCompletedResources} from './resourceProgress';
import {endsOf} from './treeMap';
import {
  heatColor,
  heatPalette,
  heatScaleFor,
  heatStep,
  type HeatMode,
  type HeatPalette,
  type HeatScale,
} from './treeMapHeat';
import {
  indexTree,
  placeWithoutSource,
  shareToGet,
  type IndexedItem,
  type TreeIndex,
} from './treeMapIndex';
import type {BubbleLook, ItemLook, MapNote} from './treeMapLook';
import {treeTotalIdentity, type TreeCalculation} from './treeTotals';

/** The tree a map is drawn of. */
export interface MappedTree {
  root: ItemTreeNode;
  /** Edits change the tree in place; this is what makes them show. */
  version: number;
  direction: GraphDirection;
  totals: TreeCalculation;
  /** How many the tree asks for at one place, before what byproducts bring in. */
  amountFor(node: ItemTreeNode): number | null;
  /** The pack has something to make it with, or, in a tree of uses, something to make of it. */
  canOpen(node: ItemTreeNode): boolean;
}

export interface MapItems {
  index: TreeIndex;
  /** What there is to get for the tree: its ends. */
  ends: readonly ItemTreeNode[];
  palette: HeatPalette;
  scale: HeatScale;
  nameOf(item: Pick<ItemTreeNode, 'key' | 'tag'>): string;
  modOf(item: Pick<ItemTreeNode, 'key'>): string | null;
  /** How many are still needed at one place. */
  amountAt(node: ItemTreeNode): number | null;
  isSupplied(node: ItemTreeNode): boolean;
  lookOf(node: ItemTreeNode): ItemLook;
  /** The same for an item as a whole, wherever the tree asks for it. */
  itemLook(item: IndexedItem): ItemLook;
  bubbleLook(item: IndexedItem): BubbleLook;
  noteOf(node: ItemTreeNode): MapNote;
  itemNote(item: IndexedItem): MapNote;
  /** Where the item can be given a recipe that it does not have yet. */
  openPlaceOf(item: IndexedItem): ItemTreeNode | undefined;
  progressOf(node: ItemTreeNode): BranchProgress;
  setGathered(nodes: readonly ItemTreeNode[], done: boolean): void;
}

const NOTHING_TO_GATHER: BranchProgress = {gathered: 0, total: 0};

export const isDone = ({gathered, total}: BranchProgress) => total > 0 && gathered === total;

/** "14 places", or "1 place". */
export const countPlaces = (places: number) => `${places} ${places === 1 ? 'place' : 'places'}`;

/** What the map and its list say about the items of a tree, coloured one way or another. */
export function useMapItems(tree: MappedTree, mode: HeatMode): MapItems {
  const {root, version, direction, totals, amountFor, canOpen} = tree;
  const data = useData();
  const {itemsByKey, imageUrl, descriptor, manifest} = data;
  const palette = heatPalette(useThemePreference().preference === 'light');
  const coverage = totals.byproductCoverageByNode;

  const amountAt = useCallback(
    (node: ItemTreeNode) => {
      const covered = coverage.get(node.id);
      return covered ? covered.remainingAmount : amountFor(node);
    },
    [amountFor, coverage],
  );
  const isSupplied = useCallback(
    (node: ItemTreeNode) => {
      const covered = coverage.get(node.id);
      return covered !== undefined && covered.remainingAmount === 0 && covered.creditedAmount > 0;
    },
    [coverage],
  );
  const index = useMemo(
    () => indexTree(root, amountAt, totals.neededByItem),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- version tracks in-place tree edits.
    [amountAt, root, totals, version],
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- as above.
  const ends = useMemo(() => endsOf(root), [root, version]);

  // The same checklist as on the Resources screen, where a tick is for one place in the tree.
  const rootKey = root.buildId ?? root.key;
  const [completed, completeResources] = useCompletedResources(descriptor, rootKey);
  const {isCatalyst} = useCatalystItems(descriptor, rootKey);
  const tickOf = useCallback(
    (node: ItemTreeNode) =>
      resourceCompletionIdentity(node, outlineAmount(node, totals.requiredByNode)),
    [totals],
  );
  const gatherable = useMemo(
    () => ({
      byproductCoverageByNode: coverage,
      kind: 'consumed' as const,
      catalysts: new Set([...index.nodes.values()].filter(isCatalyst).map(node => node.id)),
    }),
    [coverage, index, isCatalyst],
  );
  const progress = useMemo(() => {
    const gathered =
      completed.size === 0 ? [] : [...index.nodes.values()].filter(node => completed.has(tickOf(node)));
    return branchProgress(root, new Set(gathered.map(node => node.id)), gatherable);
  }, [completed, gatherable, index, root, tickOf]);
  const progressOf = useCallback(
    (node: ItemTreeNode) => progress.get(node.id) ?? NOTHING_TO_GATHER,
    [progress],
  );
  const setGathered = useCallback(
    (nodes: readonly ItemTreeNode[], done: boolean) => {
      const nodeIds = nodes.flatMap(node => gatherableNodeIdsUnder(node, gatherable));
      completeResources(
        [...new Set(nodeIds)].map(nodeId => tickOf(index.nodes.get(nodeId)!)),
        done,
      );
    },
    [completeResources, gatherable, index, tickOf],
  );

  const nameOf = useCallback(
    ({key, tag}: Pick<ItemTreeNode, 'key' | 'tag'>) =>
      displayIngredientName(itemsByKey.get(key)?.n ?? key, tag, descriptor.minecraftVersion),
    [descriptor.minecraftVersion, itemsByKey],
  );
  const modOf = useCallback(
    ({key}: Pick<ItemTreeNode, 'key'>) => {
      const mod = itemsByKey.get(key)?.m;
      return mod === undefined ? null : manifest.mods?.[mod] ?? mod;
    },
    [itemsByKey, manifest],
  );

  const scale = useMemo(
    () => heatScaleFor(index.items.map(item => item.places.length)),
    [index],
  );
  const openPlaceOf = useCallback(
    (item: IndexedItem) => {
      const place = placeWithoutSource(index, item);
      return place && canOpen(place) ? place : undefined;
    },
    [canOpen, index],
  );
  const toGet = useMemo(
    () =>
      new Map(
        [...totals.inputs, ...totals.prerequisites].map(total => [
          treeTotalIdentity(total),
          total.amount,
        ]),
      ),
    [totals],
  );
  const {lookOf, itemLook} = useMemo(() => {
    const cold = heatColor(palette, scale, 0);
    const done = {fill: palette.done, ink: '#ffffff'};
    const supplied = {fill: palette.supplied, ink: '#ffffff'};
    const pictureOf = (node: Pick<ItemTreeNode, 'key' | 'tag'>) => {
      const iconKey = projecteEmcIconItemKey(node.key);
      const icon = imageUrl(itemsByKey.get(iconKey)?.icon);
      return {name: nameOf(node), iconKey, ...(icon === undefined ? {} : {icon})};
    };
    const progressText = (places: readonly ItemTreeNode[], amount: string) => {
      const {gathered, total} = places.map(progressOf).reduce((sum, place) => ({
        gathered: sum.gathered + place.gathered,
        total: sum.total + place.total,
      }));
      if (total > 0 && gathered === total) return '✓';
      return total > 1 ? `${gathered}/${total}` : amount;
    };
    const describe = (
      node: ItemTreeNode,
      places: readonly ItemTreeNode[],
      amount: number | null,
    ): ItemLook => {
      const item = index.itemOf(node);
      const amountText = formatIngredientQuantity(node.key, amount);
      if (places.every(isSupplied)) return {...pictureOf(node), ...supplied, value: 'supplied'};
      if (mode === 'gathered') {
        const colors = places.every(place => isDone(progressOf(place))) ? done : cold;
        return {...pictureOf(node), ...colors, value: progressText(places, amountText)};
      }
      // By the item as a whole, so that the same item is the same colour wherever it is.
      const colors = heatColor(palette, scale, heatStep(scale, item.places.length));
      return {...pictureOf(node), ...colors, value: amountText};
    };

    // A canvas asks for thousands of these on every frame while the map moves.
    const looks = new Map<string, ItemLook>();
    return {
      lookOf: (node: ItemTreeNode) => {
        let look = looks.get(node.id);
        if (!look) {
          look = describe(node, [node], amountAt(node));
          looks.set(node.id, look);
        }
        return look;
      },
      itemLook: (item: IndexedItem) => describe(item.places[0], item.places, item.amount),
    };
  }, [amountAt, imageUrl, index, isSupplied, itemsByKey, mode, nameOf, palette, progressOf, scale]);

  const bubbleLook = useCallback(
    (item: IndexedItem): BubbleLook => ({
      ...itemLook(item),
      open: shareToGet(item, toGet),
      canOpen: openPlaceOf(item) !== undefined,
    }),
    [itemLook, openPlaceOf, toGet],
  );
  const howOften = useCallback(
    ({places}: IndexedItem) =>
      `${direction === 'inputs' ? 'Used' : 'Made'} in ${countPlaces(places.length)}`,
    [direction],
  );
  const itemNote = useCallback(
    (item: IndexedItem): MapNote => {
      const open = openPlaceOf(item);
      const made = direction === 'inputs' ? 'Crafted' : 'Opened';
      const choose = direction === 'inputs' ? 'Click to choose its recipe' : 'Click to choose a use';
      const details = [
        howOften(item),
        open ? choose : item.crafted > 0 && made,
        mode === 'gathered' && item.places.every(place => isDone(progressOf(place))) && 'Gathered',
      ];
      return {
        value: formatIngredientQuantity(item.key, item.amount),
        name: nameOf(item),
        details: details.filter(detail => typeof detail === 'string'),
      };
    },
    [direction, howOften, mode, nameOf, openPlaceOf, progressOf],
  );
  const noteOf = useCallback(
    (node: ItemTreeNode): MapNote => {
      const item = index.itemOf(node);
      const here = formatFullQuantity(node.key, amountAt(node));
      const inAll = `${formatFullQuantity(item.key, item.amount)} in all`;
      const parent = index.parents.get(node.id);
      const covered = coverage.get(node.id);
      const details = [
        item.places.length > 1 && `${inAll}, ${howOften(item).toLowerCase()}`,
        parent && `${direction === 'inputs' ? 'For' : 'From'} ${nameOf(parent)}`,
        covered &&
          `Byproducts bring in ${formatFullQuantity(node.key, covered.creditedAmount)}`,
        mode === 'gathered' && isDone(progressOf(node)) && 'Gathered',
      ];
      return {
        value: here,
        name: nameOf(node),
        details: details.filter(detail => typeof detail === 'string'),
      };
    },
    [amountAt, coverage, direction, howOften, index, mode, nameOf, progressOf],
  );

  return {
    index,
    ends,
    palette,
    scale,
    nameOf,
    modOf,
    amountAt,
    isSupplied,
    lookOf,
    itemLook,
    bubbleLook,
    noteOf,
    itemNote,
    openPlaceOf,
    progressOf,
    setGathered,
  };
}
