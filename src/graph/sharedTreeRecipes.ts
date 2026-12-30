import type {IngredientSelections} from '../data/ingredientAlternativeSelection.ts';
import type {Category, Recipe, RecipeRef} from '../types';
import {
  portableRecipeNameFitsCategory,
  portableRecipeNames,
  selectionsInRecipeName,
  type PortableTreeSelection,
} from './portableTree.ts';
import {recipeRefKey, type SourceChoice} from './sourceChoice.ts';
import {loadRecipesTogether, type RecipeProgress} from './treeRecipes.ts';

export interface SharedTreeRecipes {
  /** The recipe of this pack that each step means; steps nothing matches are left out. */
  refs: Map<PortableTreeSelection, RecipeRef>;
  recipes: Map<string, Recipe>;
  /** The choices that are part of the names of some steps. */
  selections: Map<PortableTreeSelection, IngredientSelections>;
  /** How many recipes could not be fetched and might have matched. */
  unreachableCount: number;
}

interface WantedRecipe {
  step: PortableTreeSelection;
  name: string;
  /** Where it may be, best guess first. */
  places: readonly RecipeRef[];
}

/**
 * Finds the recipes a shared tree means. It names them, because their positions differ between two
 * exports of the same pack, but it usually also says where each one was. That is almost always
 * still right, so only the steps it fails are looked for among everything the item can be made by.
 */
export async function findSharedTreeRecipes(
  steps: readonly PortableTreeSelection[],
  {
    categories,
    loadRecipe,
    choicesFor,
  }: {
    categories: readonly Category[];
    loadRecipe(ref: RecipeRef): Promise<Recipe>;
    choicesFor(itemKey: string): readonly SourceChoice[];
  },
  onProgress: (progress: RecipeProgress) => void,
): Promise<SharedTreeRecipes> {
  const refs = new Map<PortableTreeSelection, RecipeRef>();
  const recipes = new Map<string, Recipe>();
  const unreachable = new Set<string>();
  let loadedBefore = 0;

  /** Settles what it can, and returns the steps that are certainly not in the given places. */
  const search = async (wanted: readonly WantedRecipe[]): Promise<WantedRecipe[]> => {
    const wantedNames = new Map<string, Set<string>>();
    for (const {name, places} of wanted) {
      for (const place of places) {
        const refKey = recipeRefKey(place);
        const names = wantedNames.get(refKey) ?? new Set<string>();
        wantedNames.set(refKey, names.add(name));
      }
    }
    const foundNames = new Map<string, readonly string[]>();
    const failed = await loadRecipesTogether(
      wanted.flatMap(({places}) => places),
      loadRecipe,
      async (ref, recipe) => {
        const refKey = recipeRefKey(ref);
        const names = await recipeNames(categories[ref[0]], recipe);
        if (!names.some(name => wantedNames.get(refKey)!.has(name))) return;
        foundNames.set(refKey, names);
        recipes.set(refKey, recipe);
      },
      ({loaded, total}) =>
        onProgress({loaded: loadedBefore + loaded, total: loadedBefore + total}),
    );
    loadedBefore += wantedNames.size;

    const failedKeys = new Set(failed.map(recipeRefKey));
    return wanted.filter(({step, name, places}) => {
      const place = places.find(ref => foundNames.get(recipeRefKey(ref))?.includes(name));
      if (place) {
        refs.set(step, place);
        return false;
      }
      const unsure = places.map(recipeRefKey).filter(refKey => failedKeys.has(refKey));
      for (const refKey of unsure) unreachable.add(refKey);
      return unsure.length === 0;
    });
  };

  const refsByItem = new Map<string, RecipeRef[]>();
  const recipeRefsFor = (itemKey: string): RecipeRef[] => {
    let known = refsByItem.get(itemKey);
    if (!known) {
      known = choicesFor(itemKey).flatMap(choice => (choice.t === 'recipe' ? [choice.ref] : []));
      refsByItem.set(itemKey, known);
    }
    return known;
  };

  const elsewhere = await search(
    steps.flatMap(step => {
      if (step.source.kind !== 'recipe') return [];
      const {recipeKey: name, ref} = step.source;
      const hint = ref && recipeRefKey(ref);
      const places = recipeRefsFor(step.itemKey).filter(place => recipeRefKey(place) === hint);
      return [{step, name, places}];
    }),
  );
  await search(
    elsewhere.map(({step, name}) => ({
      step,
      name,
      places: recipeRefsFor(step.itemKey).filter(([categoryIndex]) => {
        const category = categories[categoryIndex];
        return category !== undefined && portableRecipeNameFitsCategory(name, category.id);
      }),
    })),
  );
  const selections = new Map<PortableTreeSelection, IngredientSelections>();
  for (const [step, ref] of refs) {
    const recipe = recipes.get(recipeRefKey(ref));
    if (!recipe?.aspectPage || step.source.kind !== 'recipe') continue;
    const {id} = categories[ref[0]];
    const named = await selectionsInRecipeName(id, recipe, step.source.recipeKey);
    if (named) selections.set(step, named);
  }
  return {refs, recipes, selections, unreachableCount: unreachable.size};
}

async function recipeNames(category: Category | undefined, recipe: Recipe): Promise<string[]> {
  if (!category) return [];
  try {
    return await portableRecipeNames(category.id, recipe);
  } catch (error) {
    console.info('A recipe has amounts that no stable name can be made from.', {
      categoryId: category.id,
      error,
    });
    return [];
  }
}
