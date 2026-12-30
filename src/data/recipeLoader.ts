import type {CatalogItem, Category, Recipe, RecipeRef, ShardedJsonDescriptor} from '../types.ts';
import {applyAspectSources} from './aspectSources.ts';
import {BoundedPromiseCache} from './boundedPromiseCache.ts';
import {applyCompressorAmounts} from './compressorAmounts.ts';
import {GTNH_STRUCTURED_DATA_ONLY_POLICY} from './datasetAttribution.ts';
import type {DatasetDescriptor} from './datasetCatalog.ts';
import {loadCachedDocument} from './datasetRequest.ts';
import {applyLegacyRecipeStructures} from './legacyRecipeStructures.ts';
import {reconstructLegacyReplaceableInputs} from './legacyReplaceableInputs.ts';
import {
  PREVIEW_MAX_CATEGORY_BYTES,
  recipePreviewEntryAt,
  recipePreviewImagePath,
  requirePreviewEntries,
  requireRecipePreviewCategory,
  type RecipePreviewCategoryDocument,
  type RecipePreviewEntry,
  type RecipePreviewManifest,
  type RecipePreviewPart,
} from './previewAssets.ts';
import {hasGeneratedProjecteEmcPreview} from './projecteEmc.ts';
import {recipeVisualReferenceIndices} from './publicationRights.ts';
import {RecipeSessionCache, recipeSessionCacheKey} from './recipeSessionCache.ts';
import {applyRecipeStageMetadata} from './recipeStages.ts';
import {requireRecipeStructure} from './recipeStructure.ts';
import {createLimiter} from './requestLimiter.ts';
import {promoteReturnedRecipeIngredients} from './returnedRecipeIngredients.ts';
import {
  isNonnegativeSafeInteger,
  isRecord,
  parseShardedDescriptor,
  shardPartAt,
} from './shardedJson.ts';

/** Keeps a connection busy without holding many unpacked files (up to 8 MB each) at once. */
export const MAX_PARALLEL_RECIPE_DOCUMENTS = 6;
const MAX_RECIPE_LISTS = 64;
const MAX_RECIPE_LIST_BYTES = 32 * 1024 * 1024;
const MAX_PREVIEW_LISTS = 256;
const MAX_PREVIEW_LIST_BYTES = 8 * 1024 * 1024;

/** The pack has no such recipe, so asking for it again cannot help. */
export class UnknownRecipeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnknownRecipeError';
  }
}

export interface RecipeDocument {
  value: unknown;
  bytes: number;
}

export interface RecipeLoaderOptions {
  descriptor: DatasetDescriptor;
  categories: readonly Category[];
  itemsByKey: ReadonlyMap<string, CatalogItem>;
  /** The pack may not show exported pictures, so recipes that contain one are refused. */
  structuredDataOnly: boolean;
  /** Address of a file in the export, from its path. */
  exportUrl(path: string): string;
  /** The separate set of recipe pictures, for packs that have one. */
  previews: {manifest: RecipePreviewManifest; url(path: string): string} | null;
  /** Reads and parses one file, checking its size when it is known beforehand. */
  fetchDocument(url: string, expectedBytes?: number): Promise<RecipeDocument>;
}

export interface RecipeLoader {
  getRecipe(ref: RecipeRef): Promise<Recipe>;
  /** Fails as a whole when any of the recipes cannot be loaded. */
  getRecipes(refs: readonly RecipeRef[]): Promise<Recipe[]>;
  /** A recipe that is already loaded, without starting a load. */
  peek(ref: RecipeRef): Recipe | undefined;
}

function requireRecipeArray(value: unknown, count: number, url: string): Recipe[] {
  if (!Array.isArray(value) || value.length !== count || !value.every(isRecord)) {
    throw new Error(`Invalid recipe document ${url}: expected ${count} recipe objects.`);
  }
  return value as unknown as Recipe[];
}

function requireStructuredDataOnlyRecipes(recipes: Recipe[], label: string): Recipe[] {
  const recipeIndices = recipeVisualReferenceIndices(recipes);
  if (recipeIndices.length === 0) return recipes;
  const error = new Error(
    `${label} violates ${GTNH_STRUCTURED_DATA_ONLY_POLICY}: ` +
      `${recipeIndices.length} recipe records contain exported preview references.`,
  );
  console.error(error.message, {recipeIndices: recipeIndices.slice(0, 20)});
  throw error;
}

/**
 * Loads the recipes of one published pack.
 *
 * Each recipe is asked for on its own and shares whatever is already loading: a tree can request
 * thousands at once and every file they are spread over is still downloaded a single time.
 */
export function createRecipeLoader({
  descriptor,
  categories,
  itemsByKey,
  structuredDataOnly,
  exportUrl,
  previews,
  fetchDocument,
}: RecipeLoaderOptions): RecipeLoader {
  const limited = createLimiter(MAX_PARALLEL_RECIPE_DOCUMENTS);
  const readDocument = (url: string, expectedBytes?: number) =>
    limited(() => fetchDocument(url, expectedBytes));

  const recipes = new RecipeSessionCache();
  const categoryDocuments = new Map<number, Promise<ShardedJsonDescriptor | null>>();
  const recipeLists = new BoundedPromiseCache<Recipe[]>(MAX_RECIPE_LISTS, MAX_RECIPE_LIST_BYTES);
  const previewCategories = new BoundedPromiseCache<RecipePreviewCategoryDocument>(
    MAX_PREVIEW_LISTS,
    MAX_PREVIEW_LIST_BYTES,
  );
  const previewLists = new BoundedPromiseCache<RecipePreviewEntry[]>(
    MAX_PREVIEW_LISTS,
    MAX_PREVIEW_LIST_BYTES,
  );
  const reportedPreviews = new Set<string>();

  const requireCategory = (ref: RecipeRef): Category => {
    if (
      !Array.isArray(ref) ||
      ref.length !== 2 ||
      !isNonnegativeSafeInteger(ref[0]) ||
      !isNonnegativeSafeInteger(ref[1])
    ) {
      throw new UnknownRecipeError(`Recipe access received a malformed reference: ${String(ref)}.`);
    }
    const category = categories[ref[0]];
    if (!category || !isNonnegativeSafeInteger(category.count) || ref[1] >= category.count) {
      throw new UnknownRecipeError(
        `Recipe access received an out-of-range reference ${ref[0]}:${ref[1]}.`,
      );
    }
    return category;
  };

  const requireAllowed = (list: Recipe[], url: string): Recipe[] =>
    structuredDataOnly ? requireStructuredDataOnlyRecipes(list, url) : list;

  const categoryUrl = (category: Category) => exportUrl(`${category.dir}/recipes.json`);

  /** The recipes of a small category, which its own document contains in full. */
  const inlineRecipes = async (value: unknown, category: Category): Promise<Recipe[]> => {
    const url = categoryUrl(category);
    if (!Array.isArray(value)) {
      throw new Error(
        `Invalid export document ${url}: expected a legacy recipe array or ` +
          `a sharded-array descriptor.`,
      );
    }
    const list = requireRecipeArray(value, category.count, url);
    list.forEach((recipe, index) => {
      if (recipe.structure === undefined) return;
      recipe.structure = requireRecipeStructure(
        recipe.structure,
        `${url} recipe ${index}.structure`,
      );
    });
    return requireAllowed(
      await applyLegacyRecipeStructures(list, descriptor.publicationId, category),
      url,
    );
  };

  /** How a large category is split into files, or null when its document has every recipe. */
  const loadParts = (
    categoryIndex: number,
    category: Category,
  ): Promise<ShardedJsonDescriptor | null> =>
    loadCachedDocument(categoryDocuments, categoryIndex, async () => {
      const url = categoryUrl(category);
      const {value, bytes} = await readDocument(url);
      const parts = parseShardedDescriptor(value, 'array', url);
      if (!parts) {
        const list = await inlineRecipes(value, category);
        // Kept with the other lists, so the lookup that follows does not read the file again.
        await recipeLists.getOrLoad(url, async () => ({value: list, bytes}));
        return null;
      }
      if (parts.count !== category.count) {
        throw new Error(
          `Recipe descriptor ${url} contains ${parts.count} entries; ` +
            `category metadata declares ${category.count}.`,
        );
      }
      return parts;
    });

  const loadExportedRecipe = async (
    [categoryIndex, recipeIndex]: RecipeRef,
    category: Category,
  ): Promise<Recipe> => {
    const parts = await loadParts(categoryIndex, category);
    if (!parts) {
      const url = categoryUrl(category);
      const list = await recipeLists.getOrLoad(url, async () => {
        const {value, bytes} = await readDocument(url);
        return {value: await inlineRecipes(value, category), bytes};
      });
      return list[recipeIndex];
    }
    const part = shardPartAt(parts, recipeIndex);
    if (!part) {
      throw new UnknownRecipeError(
        `Recipe reference ${categoryIndex}:${recipeIndex} is not covered by its shard descriptor.`,
      );
    }
    const url = exportUrl(part.path);
    const list = await recipeLists.getOrLoad(url, async () => {
      const {value, bytes} = await readDocument(url, part.bytes);
      return {value: requireAllowed(requireRecipeArray(value, part.count, url), url), bytes};
    });
    return list[recipeIndex - part.start!];
  };

  const loadPreviewPart = (part: RecipePreviewPart): Promise<RecipePreviewEntry[]> => {
    const {manifest, url: previewUrl} = previews!;
    const url = previewUrl(part.path);
    return previewLists.getOrLoad(url, async () => {
      try {
        const {value, bytes} = await readDocument(url, part.bytes);
        return {value: requirePreviewEntries(value, part.count, url, manifest.packs), bytes};
      } catch (error) {
        console.error('Required recipe-preview metadata shard failed.', {
          path: part.path,
          start: part.start,
          count: part.count,
          error,
        });
        throw error;
      }
    });
  };

  const loadPreview = async (
    [categoryIndex, recipeIndex]: RecipeRef,
    category: Category,
  ): Promise<RecipePreviewEntry> => {
    const {manifest, url: previewUrl} = previews!;
    const url = previewUrl(`categories/${String(categoryIndex).padStart(3, '0')}.json`);
    const document = await previewCategories.getOrLoad(url, async () => {
      const {value, bytes} = await readDocument(url);
      if (bytes > PREVIEW_MAX_CATEGORY_BYTES) {
        throw new Error(
          `Recipe-preview category ${url} is ${bytes} bytes, above the ` +
            `${PREVIEW_MAX_CATEGORY_BYTES}-byte sidecar contract.`,
        );
      }
      return {
        value: requireRecipePreviewCategory(
          value,
          categoryIndex,
          category.id,
          category.count,
          url,
          manifest.packs,
        ),
        bytes,
      };
    });
    return recipePreviewEntryAt(document, recipeIndex, loadPreviewPart);
  };

  /** Explains a recipe without a picture, once each, so a long list does not repeat itself. */
  const reportMissingPreview = (ref: RecipeRef, category: Category, recipe: Recipe): void => {
    const generated = hasGeneratedProjecteEmcPreview(recipe, category.id);
    const key = generated ? `generated:${ref[0]}` : recipeSessionCacheKey(ref);
    if (reportedPreviews.has(key)) return;
    reportedPreviews.add(key);
    const datasetIdentity = descriptor.publicationId;
    if (generated) {
      console.info(
        'ProjectE EMC recipes use generated conversion previews; no JEI screenshot is expected.',
        {datasetIdentity, categoryId: category.id},
      );
      return;
    }
    console.error(
      'JEI layout preview is unavailable because the exporter did not produce one; ' +
        'the structured recipe remains visible.',
      {
        datasetIdentity,
        categoryId: category.id,
        categoryIndex: ref[0],
        recipeIndex: ref[1],
        recipeId: recipe.id,
      },
    );
  };

  const loadRecipe = async (ref: RecipeRef): Promise<Recipe> => {
    const category = requireCategory(ref);
    const [exported, preview] = await Promise.all([
      loadExportedRecipe(ref, category),
      previews ? loadPreview(ref, category) : null,
    ]);
    const recipe = applyAspectSources(
      promoteReturnedRecipeIngredients(
        reconstructLegacyReplaceableInputs(
          applyCompressorAmounts(
            applyRecipeStageMetadata(exported, descriptor),
            category,
            ref[1],
            descriptor,
          ),
          category,
          descriptor.minecraftVersion,
          itemsByKey,
        ),
      ),
      category,
    );
    if (!previews) return recipe;
    if (recipe.img) {
      throw new Error(
        `Core recipe ${ref.join(':')} unexpectedly contains an image while its ` +
          'external preview sidecar is active.',
      );
    }
    if (!preview) {
      reportMissingPreview(ref, category, recipe);
      return recipe;
    }
    return {...recipe, img: recipePreviewImagePath(preview), w: preview[3], h: preview[4]};
  };

  const getRecipe = async (ref: RecipeRef): Promise<Recipe> => {
    requireCategory(ref);
    return recipes.getOrLoad(ref, () => loadRecipe(ref));
  };

  return {
    getRecipe,
    getRecipes: refs => Promise.all(refs.map(getRecipe)),
    peek: ref => recipes.peek(ref),
  };
}
