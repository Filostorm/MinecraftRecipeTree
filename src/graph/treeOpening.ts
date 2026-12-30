import {isAspectSource} from '../data/aspectSources.ts';
import type {Category, Recipe, RecipeRef} from '../types';
import {copyRecipeExpansion} from './expansionOwnership.ts';
import type {GraphSession, StoredGraphSource} from './graphSession';
import type {ProductionPlan} from './machineParallels';
import type {ItemTreeNode} from './model';
import type {PortableRecipeTree, PortableTreeSelection} from './portableTree';
import {attachDrop, attachRecipe, type RecipeTreeContext} from './recipeExpansion.ts';
import {findSharedTreeRecipes} from './sharedTreeRecipes.ts';
import {recipeRefKey, storedDropChoice, type SourceChoice} from './sourceChoice.ts';
import {rebuildTree, type SkippedSelection, type TreeSelection} from './treeRebuild.ts';
import {loadRecipesTogether, type RecipeProgress} from './treeRecipes.ts';

/** A tree this device saved, or one that came from a file or the account. */
export type TreeToOpen =
  | {kind: 'saved'; tree: GraphSession}
  | {kind: 'shared'; tree: PortableRecipeTree};

export interface TreeOpeningPack {
  categories: readonly Category[];
  loadRecipe(ref: RecipeRef): Promise<Recipe>;
  /** Every way to obtain or use an item, whichever way the tree is read. */
  choicesFor(itemKey: string): readonly SourceChoice[];
}

export interface PreparedTree {
  /** Recipes that could not be fetched. Building anyway leaves out their branches. */
  unreachableCount: number;
  build(root: ItemTreeNode, context: RecipeTreeContext): BuiltTree;
}

export interface BuiltTree {
  restoredCount: number;
  lostBranches: LostBranch[];
}

/** A step of the tree this pack no longer has, with everything that hung below it. */
export interface LostBranch {
  itemKey: string;
  /** The items above it, starting from the root. */
  trail: string[];
  reason: string;
  /** What a shared tree calls the recipe. */
  recipeKey?: string;
  stepsBelow: number;
}

/**
 * Fetches everything a tree needs, however long that takes. Building it afterwards is a single
 * step, so a tree is either shown whole or not at all.
 */
export async function prepareTree(
  opened: TreeToOpen,
  pack: TreeOpeningPack,
  onProgress: (progress: RecipeProgress) => void,
): Promise<PreparedTree> {
  if (opened.kind === 'saved') {
    const {tree} = opened;
    const recipes = new Map<string, Recipe>();
    const unreachable = await loadRecipesTogether(
      // A deferred step only points at a recipe that is shown elsewhere in the tree.
      tree.selections.flatMap(({source, deferred}) =>
        source.kind === 'recipe' && !deferred ? [source.ref] : [],
      ),
      pack.loadRecipe,
      (ref, recipe) => void recipes.set(recipeRefKey(ref), recipe),
      onProgress,
    );
    return {
      unreachableCount: unreachable.length,
      build: (root, context) =>
        buildTree(root, tree, selection => selection.source, recipes, pack, context),
    };
  }

  const {tree} = opened;
  const {refs, recipes, selections, unreachableCount} = await findSharedTreeRecipes(
    tree.selections,
    pack,
    onProgress,
  );
  const sourceOf = (selection: PortableTreeSelection): StoredGraphSource => {
    if (selection.source.kind !== 'recipe') return selection.source;
    const ref = refs.get(selection);
    if (!ref) throw new Error('This recipe was not found in the selected pack.');
    const named = selections.get(selection);
    return {...selection.source, ref, ...(named ? {ingredientSelections: named} : {})};
  };
  return {
    unreachableCount,
    build: (root, context) => buildTree(root, tree, sourceOf, recipes, pack, context),
  };
}

/** What saved and shared trees have in common. */
type OpenedSelection = TreeSelection & {source: {kind: string; recipeKey?: string}};

function buildTree<Selection extends OpenedSelection>(
  root: ItemTreeNode,
  tree: {selections: readonly Selection[]; productionPlan?: ProductionPlan},
  sourceOf: (selection: Selection) => StoredGraphSource,
  recipes: ReadonlyMap<string, Recipe>,
  {choicesFor}: TreeOpeningPack,
  context: RecipeTreeContext,
): BuiltTree {
  root.productionPlan = tree.productionPlan ? {...tree.productionPlan} : undefined;
  const stepsBelow = new Map<string, Selection[]>();
  for (const selection of tree.selections) {
    if (selection.path.length === 0) continue;
    const place = selection.path.slice(0, -1).join('.');
    const siblings = stepsBelow.get(place);
    if (siblings) siblings.push(selection);
    else stepsBelow.set(place, [selection]);
  }
  const {restored, skipped} = rebuildTree(root, tree.selections, (node, selection) => {
    const source = sourceOf(selection);
    if (source.kind !== 'recipe') {
      const choice = storedDropChoice(choicesFor(node.key), source);
      if (!choice) throw new Error(`This ${source.kind} was not found in the selected pack.`);
      attachDrop(node, choice);
    } else if (selection.deferred) {
      node.deferredRecipeExpansion = copyRecipeExpansion(source);
    } else {
      const recipe = recipes.get(recipeRefKey(source.ref));
      const used =
        context.direction === 'inputs' && recipe?.aspectPage
          ? aspectSourceInTree(recipe, stepsBelow.get(selection.path.join('.')) ?? [])
          : undefined;
      const refusal = attachRecipe(
        node,
        used === undefined ? source : {...source, ingredientSelections: {[used]: used}},
        recipe,
        context,
      );
      if (refusal) throw new Error(REFUSAL_MESSAGES[refusal]);
    }
  });
  return {
    restoredCount: restored.length,
    lostBranches: lostBranches(tree.selections, skipped),
  };
}

/**
 * The item a saved tree takes an aspect from. Trees from when every item of the page was thought to
 * be needed can go on from several of them; the first that is worked out there stays.
 */
function aspectSourceInTree(
  recipe: Recipe,
  stepsBelow: readonly OpenedSelection[],
): string | undefined {
  const sources = stepsBelow.filter(({itemKey}) => isAspectSource(recipe, itemKey));
  return (sources.find(({deferred}) => !deferred) ?? sources[0])?.itemKey;
}

function lostBranches<Selection extends OpenedSelection>(
  selections: readonly Selection[],
  skipped: readonly SkippedSelection<Selection>[],
): LostBranch[] {
  if (skipped.length === 0) return [];
  const itemKeys = new Map(
    selections.map(({path, itemKey}) => [path.join('.'), itemKey] as const),
  );
  const branches = new Map<string, LostBranch>();
  for (const {selection, reason, error} of skipped) {
    const {path, itemKey, source} = selection;
    const above = path.map((_, depth) => path.slice(0, depth).join('.'));
    const branch = above.map(place => branches.get(place)).find(found => found !== undefined);
    if (reason === 'dependent' && branch) {
      branch.stepsBelow += 1;
      continue;
    }
    branches.set(path.join('.'), {
      itemKey,
      trail: above.flatMap(place => itemKeys.get(place) ?? []),
      reason:
        reason === 'dependent'
          ? 'The step above it is missing from the tree.'
          : reason === 'duplicate'
            ? 'The tree already has a recipe in this place.'
            : error instanceof Error
              ? error.message
              : String(error),
      ...(source.recipeKey ? {recipeKey: source.recipeKey} : {}),
      stepsBelow: 0,
    });
  }
  return [...branches.values()];
}

const REFUSAL_MESSAGES = {
  unavailable: 'This recipe could not be loaded from the selected pack.',
  hidden: 'This recipe only moves a fluid between containers, so trees leave it out.',
  unrelated: 'This recipe no longer involves the item.',
} as const;
