import type {DatasetDescriptor} from '../data/datasetCatalog.ts';
import {packNameKey} from '../data/packName.ts';
import {portableTreeBelongsToPack} from '../graph/portableTree.ts';
import type {SyncedTreeSummary} from './treeSyncEngine.ts';

export interface SyncedPackTrees<Dataset> {
  key: string;
  name: string;
  minecraftVersion: string;
  /** The pack as this site or app can open it; null when it is not available here. */
  dataset: Dataset | null;
  trees: SyncedTreeSummary[];
}

type PackDescriptor = Pick<DatasetDescriptor, 'minecraftVersion' | 'displayName' | 'slug'>;

function belongs(tree: SyncedTreeSummary, descriptor: PackDescriptor): boolean {
  return portableTreeBelongsToPack(
    {minecraftVersion: tree.minecraftVersion, name: tree.packName},
    descriptor,
  );
}

/** The account's trees for the open pack, then every other pack's, most recently changed first. */
export function groupTreesByPack<Dataset extends PackDescriptor>(
  trees: readonly SyncedTreeSummary[],
  selected: PackDescriptor,
  datasets: readonly Dataset[],
): {packTrees: SyncedTreeSummary[]; otherPacks: Array<SyncedPackTrees<Dataset>>} {
  const packTrees: SyncedTreeSummary[] = [];
  const others = new Map<string, SyncedPackTrees<Dataset>>();
  for (const tree of trees) {
    if (belongs(tree, selected)) {
      packTrees.push(tree);
      continue;
    }
    const name = tree.packName ?? 'Minecraft';
    const key = `${tree.minecraftVersion}|${packNameKey(name)}`;
    let pack = others.get(key);
    if (!pack) {
      pack = {
        key,
        name,
        minecraftVersion: tree.minecraftVersion,
        // A tree that names no pack fits any pack of its version, so none can be picked for it.
        dataset: tree.packName == null ? null : datasets.find(entry => belongs(tree, entry)) ?? null,
        trees: [],
      };
      others.set(key, pack);
    }
    pack.trees.push(tree);
  }
  return {packTrees, otherPacks: [...others.values()]};
}

/** Trees made on the website or before worlds were named. */
export const NO_WORLD = '';

/** Every world the trees were made in, by name; empty when there is nothing to choose between. */
export function worldChoices(trees: readonly SyncedTreeSummary[]): string[] {
  const names = [...new Set(trees.map(tree => tree.worldName ?? NO_WORLD))];
  if (names.length < 2) return [];
  return names.sort((left, right) =>
    left === NO_WORLD ? 1 : right === NO_WORLD ? -1 : left.localeCompare(right));
}

export function treesOfWorld(
  trees: readonly SyncedTreeSummary[],
  world: string | null,
): readonly SyncedTreeSummary[] {
  return world === null ? trees : trees.filter(tree => (tree.worldName ?? NO_WORLD) === world);
}

/** "item|minecraft:sticky_piston" -> "Sticky Piston", for items whose pack is not loaded. */
export function itemLabelFromKey(itemKey: string): string {
  const id = itemKey.split('|')[1] ?? itemKey;
  const path = id.split('@')[0].split(':')[1] ?? id;
  const words = path.split(/[_/.\s]+/u).filter(Boolean);
  if (words.length === 0) return itemKey;
  return words.map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
}
