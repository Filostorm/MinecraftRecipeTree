import type {AspectPage, Category, Recipe, SlotEntry} from '../types.ts';

/** ThaumicJEI's list of the items that contain an aspect. */
export const ASPECT_SOURCE_CATEGORY = 'THAUMCRAFT_ASPECT_FROM_ITEMSTACK';

/**
 * Turns a page of items that contain an aspect into what it means: any one of them is enough, and
 * the number on it is how much of the aspect it gives. The export lists them all as ingredients,
 * each needed that many times for a single aspect. Published packs never change, so this is put
 * right whenever such a page is loaded, the way the 1.12.2 mod does it in the game.
 */
export function applyAspectSources(recipe: Recipe, category: Pick<Category, 'id'>): Recipe {
  if (category.id !== ASPECT_SOURCE_CATEGORY || recipe.out?.length !== 1) return recipe;
  if (recipe.out[0].length !== 1) return recipe;
  // The exporter took items that crafting gives back for tools, but these are used up as well.
  const {cat, retained: _retained, ...rest} = recipe;
  const listed = [...(recipe.in ?? []), ...(cat ?? [])];
  const amounts = new Map<string, number>();
  for (const [key, amount] of listed.flat()) {
    if (amount <= 0) continue;
    // One item listed twice differs in a way its key does not tell, so count on the least.
    amounts.set(key, Math.min(amount, amounts.get(key) ?? amount));
  }
  if (amounts.size === 0) return recipe;
  // Pages start with the richest item, which is the one the game suggests.
  const yields = Object.fromEntries([...amounts].sort(([, left], [, right]) => right - left));
  const page: AspectPage = {in: recipe.in ?? [], cat: cat ?? [], out: recipe.out, yields};
  return usingSource({...rest, aspectPage: page}, page, Object.keys(yields)[0]);
}

function usingSource(recipe: Recipe, page: AspectPage, source: string): Recipe {
  const sources = [source, ...Object.keys(page.yields).filter(key => key !== source)];
  const [[aspect]] = page.out;
  return {
    ...recipe,
    in: [sources.map((key): SlotEntry => [key, 1])],
    out: [[[aspect[0], page.yields[source]]]],
  };
}

export function isAspectSource(recipe: Recipe | undefined, itemKey: string): boolean {
  return recipe?.aspectPage !== undefined && Object.hasOwn(recipe.aspectPage.yields, itemKey);
}

/** The same page with another of its items in use, which changes how much aspect a run makes. */
export function withAspectSource(recipe: Recipe, itemKey: string): Recipe {
  const page = recipe.aspectPage;
  if (!page || !isAspectSource(recipe, itemKey) || recipe.in?.[0]?.[0]?.[0] === itemKey) {
    return recipe;
  }
  return usingSource(recipe, page, itemKey);
}

/**
 * The one choice that counts on such a page. Choices from when it was a list of ingredients can
 * name several of its items.
 */
export function aspectSourceSelection(
  recipe: Recipe,
  selections: Readonly<Record<string, string>> | undefined,
): Record<string, string> | undefined {
  const chosen = Object.entries(selections ?? {}).find(
    ([slot, selected]) => isAspectSource(recipe, slot) && isAspectSource(recipe, selected),
  );
  return chosen && {[chosen[0]]: chosen[1]};
}

/** The item an aspect is taken from, with the number on it, when these choices are made. */
export function aspectSourceInUse(
  page: AspectPage,
  recipe: Recipe,
  selections: Readonly<Record<string, string>> | undefined,
): SlotEntry {
  const [chosen] = Object.values(aspectSourceSelection(recipe, selections) ?? {});
  const key = chosen ?? recipe.in![0][0][0];
  return [key, page.yields[key]];
}

/** Starts from the item someone came from, instead of the one the page suggests. */
export function usedAspectSource(
  category: Pick<Category, 'id'> | undefined,
  itemKey: string,
): Record<string, string> | undefined {
  return category?.id === ASPECT_SOURCE_CATEGORY ? {[itemKey]: itemKey} : undefined;
}
