import {UnknownRecipeError} from '../data/recipeLoader.ts';
import type {Recipe, RecipeRef} from '../types';
import {recipeRefKey} from './sourceChoice.ts';

/** How long to wait for the next recipe before the rest are taken to be unreachable. */
export const RECIPE_STALL_MS = 20_000;
/** A timer this late means the device slept, not that the recipes were slow. */
const SLEEP_ALLOWANCE_MS = 5_000;

export interface RecipeProgress {
  loaded: number;
  total: number;
}

/**
 * Asks for every recipe at once, because the files they are spread over are then read a single time
 * however large the tree is.
 *
 * Resolves with the recipes that could not be fetched. One the pack does not have is not among
 * them: it is simply never received.
 */
export function loadRecipesTogether(
  refs: readonly RecipeRef[],
  loadRecipe: (ref: RecipeRef) => Promise<Recipe>,
  receive: (ref: RecipeRef, recipe: Recipe) => void | Promise<void>,
  onProgress?: (progress: RecipeProgress) => void,
): Promise<RecipeRef[]> {
  const waiting = new Map(refs.map(ref => [recipeRefKey(ref), ref]));
  const total = waiting.size;
  const unreachable: RecipeRef[] = [];
  if (total === 0) return Promise.resolve(unreachable);

  return new Promise(resolve => {
    let lastArrival = Date.now();
    let stallTimer: ReturnType<typeof setTimeout>;
    const finish = () => {
      clearTimeout(stallTimer);
      resolve(unreachable);
    };
    const watchForStall = (delay: number) => {
      const due = Date.now() + delay;
      stallTimer = setTimeout(() => {
        const now = Date.now();
        if (now - due > SLEEP_ALLOWANCE_MS) lastArrival = now;
        const quiet = now - lastArrival;
        if (quiet < RECIPE_STALL_MS) {
          watchForStall(RECIPE_STALL_MS - quiet);
          return;
        }
        console.error('Recipes stopped arriving, so the rest were given up on.', {
          missing: waiting.size,
          total,
        });
        unreachable.push(...waiting.values());
        waiting.clear();
        finish();
      }, delay);
    };
    const settle = (key: string) => {
      if (!waiting.delete(key)) return;
      lastArrival = Date.now();
      onProgress?.({loaded: total - waiting.size, total});
      if (waiting.size === 0) finish();
    };

    watchForStall(RECIPE_STALL_MS);
    for (const [key, ref] of [...waiting]) {
      loadRecipe(ref)
        .then(recipe => (waiting.has(key) ? receive(ref, recipe) : undefined))
        .catch(error => {
          if (error instanceof UnknownRecipeError || !waiting.has(key)) return;
          if (unreachable.length === 0) {
            console.error('A recipe of this tree could not be fetched.', {recipeRef: ref, error});
          }
          unreachable.push(ref);
        })
        .then(() => settle(key));
    }
  });
}
