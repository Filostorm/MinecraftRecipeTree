import {aspectSourceSelection, isAspectSource, withAspectSource} from '../data/aspectSources.ts';
import {applyIngredientSelections} from '../data/ingredientAlternativeSelection.ts';
import {recipeDisplayTitle} from '../data/recipeTitles.ts';
import {
  isFluidContainerTransferRecipe,
  isRedundantFluidContainerRecipe,
} from '../data/recipeVisibility.ts';
import {slotSummary} from '../data/slotSummary.ts';
import type {CatalogItem, Category, Recipe, RecipeRef} from '../types';
import {recipeChildrenForDirection} from './direction.ts';
import type {DirectedRecipeChild, GraphDirection} from './direction.ts';
import {manualRetentionOverrideFor} from './manualRetentionOverrides.ts';
import type {ManualRetentionOverrides} from './manualRetentionOverrides.ts';
import type {DeferredRecipeExpansion, ItemTreeNode} from './model';
import {catalystOverride, childRequirementId} from './resourceIdentity.ts';
import type {DropSourceChoice} from './sourceChoice.ts';

/** What placing a recipe in a tree depends on besides the recipe itself. */
export interface RecipeTreeContext {
  categories: readonly Category[];
  itemsByKey: ReadonlyMap<string, CatalogItem>;
  direction: GraphDirection;
  /** The places in this tree the user has called a tool, or said are not one. */
  catalysts: ReadonlySet<string>;
  retentionOverrides: Readonly<ManualRetentionOverrides>;
}

/**
 * Why a recipe was not placed: it could not be read, the tree never shows its kind, or it has
 * nothing to do with the item.
 */
export type RecipeRefusal = 'unavailable' | 'hidden' | 'unrelated';

/** The start of a tree counts one run of its recipe, however much that makes. */
export function matchRootToRecipe(root: ItemTreeNode, recipe: Recipe): void {
  const made = slotSummary(recipe.out).find(
    ({key, alternatives}) => key === root.key || alternatives.includes(root.key),
  );
  if (made) root.amount = made.amount;
}

/** Give an item a recipe that is already loaded, with one child for each thing it involves. */
export function attachRecipe(
  node: ItemTreeNode,
  {ref, allowFluidTransfer, ingredientSelections}: DeferredRecipeExpansion,
  exportedRecipe: Recipe | undefined,
  context: RecipeTreeContext,
): RecipeRefusal | null {
  const {categories, itemsByKey, direction} = context;
  const category = categories[ref[0]];
  if (!exportedRecipe || !category || exportedRecipe.err) {
    console.error('The selected graph recipe is unavailable or invalid.', {
      itemKey: node.key,
      recipeRef: ref,
      recipeLoaded: !!exportedRecipe,
      categoryLoaded: !!category,
      recipeError: exportedRecipe?.err,
    });
    return 'unavailable';
  }
  const recipe =
    direction === 'outputs' && isAspectSource(exportedRecipe, node.key)
      ? withAspectSource(exportedRecipe, node.key)
      : applyIngredientSelections(exportedRecipe, ingredientSelections);
  if (isRedundantFluidContainerRecipe(recipe, itemsByKey)) {
    console.info('A redundant fluid-container recipe was excluded from the graph.', {
      itemKey: node.key,
      recipeRef: ref,
    });
    return 'hidden';
  }
  if (!allowFluidTransfer && isFluidContainerTransferRecipe(recipe, itemsByKey, category)) {
    console.info('A fluid container-transfer recipe was suppressed by the default filter.', {
      itemKey: node.key,
      recipeRef: ref,
    });
    return 'hidden';
  }

  // Other ingredients keep the amount the recipe above them asks for.
  if (direction === 'outputs' || node.id === 'root') {
    const slots =
      direction === 'outputs'
        ? recipeChildrenForDirection(recipe, 'inputs')
        : slotSummary(recipe.out);
    const slot = slots.find(
      candidate => candidate.key === node.key || candidate.alternatives.includes(node.key),
    );
    if (!slot) {
      console.error(
        direction === 'outputs'
          ? 'An output-directed recipe does not use its graph anchor item.'
          : 'An ingredient-directed root recipe does not produce its graph root item.',
        {itemKey: node.key, recipeRef: ref},
      );
      return 'unrelated';
    }
    node.amount = slot.amount;
  }

  const ancestors = [...node.ancestors, node.key];
  const chosen = recipe.aspectPage
    ? aspectSourceSelection(recipe, ingredientSelections)
    : ingredientSelections;
  const selections = Object.entries(chosen ?? {});
  node.collapsedSource = undefined;
  node.source = {
    id: `${node.id}.s`,
    kind: 'recipe',
    ref,
    recipe,
    dir: category.dir,
    catTitle: recipeDisplayTitle(category.title, exportedRecipe),
    direction,
    ingredientSelections: selections.length > 0 ? {...chosen} : undefined,
    allowFluidTransfer: allowFluidTransfer || undefined,
    inputs: recipeChildrenForDirection(recipe, direction).map((child, index) =>
      childNode(node, ref, child, index, ancestors, selections, context),
    ),
  };
  return null;
}

function childNode(
  parent: ItemTreeNode,
  ref: RecipeRef,
  child: DirectedRecipeChild,
  index: number,
  ancestors: string[],
  selections: readonly [selectionKey: string, selectedKey: string][],
  {direction, catalysts, retentionOverrides}: RecipeTreeContext,
): ItemTreeNode {
  const id = `${parent.id}.s.${index}`;
  const {key} = child;
  const requirementId = childRequirementId(parent, ref, index, direction);
  // A node the user called a tool is one again when this branch is built back, which is what makes
  // the mark survive a collapse, a recipe change further up, or a restart.
  const kept =
    catalystOverride(catalysts, {id, key, requirementId}) ??
    (direction === 'inputs'
      ? manualRetentionOverrideFor(retentionOverrides, ref, key)
      : undefined);
  const nonConsumed = kept ?? child.nonConsumed;
  return {
    id,
    requirementId,
    key,
    amount: child.amount,
    variantCount: child.variants,
    alternatives: child.alternatives,
    selectionKey:
      selections.find(
        ([selectionKey, selectedKey]) =>
          selectedKey === key && child.alternatives.includes(selectionKey),
      )?.[0] ?? key,
    tag: child.tag,
    nonConsumed,
    retentionMode: kept === undefined ? child.retentionMode : kept ? 'reusable' : undefined,
    retentionUses: kept === undefined ? child.retentionUses : undefined,
    consumptionProbability:
      child.probabilityRole === 'consume' && !nonConsumed ? child.probability : undefined,
    productionProbability: child.probabilityRole === 'produce' ? child.probability : undefined,
    ancestors,
    cyclic: ancestors.includes(key),
  };
}

/** Give an item a mob or a block as its source. */
export function attachDrop(node: ItemTreeNode, choice: DropSourceChoice): void {
  node.deferredRecipeExpansion = undefined;
  node.collapsedSource = undefined;
  node.source = {
    id: `${node.id}.s`,
    ...(choice.t === 'mob'
      ? {kind: 'mob' as const, mob: choice.mob}
      : {kind: 'block' as const, blockKey: choice.blockKey}),
    stat: choice.stat,
    inputs: [],
  };
}
