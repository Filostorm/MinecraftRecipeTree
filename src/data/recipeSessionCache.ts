import type {Recipe, RecipeRef} from '../types';

/** As many as the largest tree that can be saved has, so reopening one keeps all its recipes. */
export const MAX_SESSION_RECIPES = 8192;

export function recipeSessionCacheKey([categoryIndex, recipeIndex]: RecipeRef): string {
  return `${categoryIndex}:${recipeIndex}`;
}

/**
 * Keeps recently resolved recipe cards available while the active dataset remains mounted.
 * Raw recipe shards have a separate byte-bounded cache; this smaller object cache prevents
 * closing and reopening an item from repeating recipe normalization and classification.
 */
export class RecipeSessionCache {
  private readonly entries = new Map<string, Recipe>();
  private readonly loading = new Map<string, Promise<Recipe>>();
  private readonly maximumEntries: number;

  constructor(maximumEntries = MAX_SESSION_RECIPES) {
    if (!Number.isSafeInteger(maximumEntries) || maximumEntries <= 0) {
      throw new Error('Recipe session cache requires a positive safe entry limit.');
    }
    this.maximumEntries = maximumEntries;
  }

  /** Read without changing recency, so React renders remain side-effect free. */
  peek(ref: RecipeRef): Recipe | undefined {
    return this.entries.get(recipeSessionCacheKey(ref));
  }

  /** The kept recipe, or one load shared by everyone who asks before it finishes. */
  getOrLoad(ref: RecipeRef, load: () => Promise<Recipe>): Promise<Recipe> {
    const key = recipeSessionCacheKey(ref);
    const cached = this.entries.get(key);
    if (cached) {
      this.keep(key, cached);
      return Promise.resolve(cached);
    }
    const running = this.loading.get(key);
    if (running) return running;
    const started = load()
      .then(recipe => {
        this.keep(key, recipe);
        return recipe;
      })
      .finally(() => this.loading.delete(key));
    this.loading.set(key, started);
    return started;
  }

  /** Map insertion order is the order of last use, so the first entries are dropped first. */
  private keep(key: string, recipe: Recipe): void {
    this.entries.delete(key);
    this.entries.set(key, recipe);
    while (this.entries.size > this.maximumEntries) {
      const oldest = this.entries.keys().next().value as string | undefined;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
