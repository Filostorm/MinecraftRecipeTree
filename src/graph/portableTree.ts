import {inputsAsListedByJei} from '../data/compressorAmounts.ts';
import {aspectSourceInUse} from '../data/aspectSources.ts';
import type {DatasetDescriptor} from '../data/datasetCatalog.ts';
import type {IngredientSelections} from '../data/ingredientAlternativeSelection.ts';
import {samePackName} from '../data/packName.ts';
import type {AspectPage, Category, Recipe, RecipeRef, SlotEntry} from '../types.ts';
import type {GraphSession, StoredGraphSource} from './graphSession.ts';
import {recipeRefKey} from './sourceChoice.ts';

export const PORTABLE_TREE_FORMAT = 'minecraft-recipe-tree';
export const PORTABLE_TREE_VERSION = 1;
export const MAX_PORTABLE_TREE_BYTES = 1_048_576;

export type PortableTreeSource =
  | {
      kind: 'recipe';
      recipeKey: string;
      ref?: RecipeRef;
      allowFluidTransfer?: true;
      ingredientSelections?: IngredientSelections;
    }
  | {kind: 'mob'; mobId: string}
  | {kind: 'block'; blockKey: string};

export interface PortableTreeSelection {
  path: number[];
  itemKey: string;
  source: PortableTreeSource;
  deferred?: true;
}

export interface PortableRecipeTree {
  format: typeof PORTABLE_TREE_FORMAT;
  version: typeof PORTABLE_TREE_VERSION;
  createdAt: string;
  pack: {
    minecraftVersion: string;
    name?: string;
    version?: string;
    slug?: string;
    publicationId?: string;
  };
  rootKey: string;
  direction: GraphSession['direction'];
  productionPlan?: GraphSession['productionPlan'];
  selections: PortableTreeSelection[];
}

function plainDecimal(value: number): string {
  if (!Number.isFinite(value)) {
    throw new Error(`Recipe quantity ${String(value)} cannot be used in a stable recipe identity.`);
  }
  const raw = String(value);
  if (!/[eE]/u.test(raw)) return raw;
  const [coefficient, exponentText] = raw.toLowerCase().split('e');
  const exponent = Number(exponentText);
  const negative = coefficient.startsWith('-');
  const unsigned = negative ? coefficient.slice(1) : coefficient;
  const [integer, fraction = ''] = unsigned.split('.');
  const digits = integer + fraction;
  const decimalIndex = integer.length + exponent;
  const expanded =
    decimalIndex <= 0
      ? `0.${'0'.repeat(-decimalIndex)}${digits}`
      : decimalIndex >= digits.length
        ? `${digits}${'0'.repeat(decimalIndex - digits.length)}`
        : `${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`;
  return negative ? `-${expanded}` : expanded;
}

function appendIdentityField(target: string[], value: string): void {
  // Java String.length() and JavaScript string.length both count UTF-16 code units.
  target.push(`${value.length}:${value};`);
}

function appendIdentitySlots(
  target: string[],
  role: 'inputs' | 'outputs',
  slots: readonly (readonly SlotEntry[])[],
): void {
  appendIdentityField(target, role);
  target.push(`${slots.length};`);
  for (const slot of slots) {
    if (slot.length === 0) {
      throw new Error(`Stable recipe identity cannot encode an empty ${role} slot.`);
    }
    const alternatives = slot
      .map(entry => `${entry[0]}\0${plainDecimal(entry[1])}`)
      .sort();
    target.push(`${alternatives.length};`);
    for (const alternative of alternatives) appendIdentityField(target, alternative);
  }
}

async function sha256Hex(value: string): Promise<string> {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi?.subtle) {
    throw new Error('Web Crypto is required to resolve semantic recipe identities.');
  }
  const digest = await cryptoApi.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return [...new Uint8Array(digest)]
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Reconstruct the exact identity emitted by the 1.12 in-game recipe viewer.
 * Older hosted publications do not carry recipe.id for every JEI wrapper, so
 * matching their ordered input/output semantics is the only stable option.
 */
export async function portableRecipeKey(
  categoryId: string,
  recipe: Recipe,
): Promise<string | null> {
  if (recipe.id) return `${categoryId}|${recipe.id}`;
  const listed = recipe.aspectPage ?? recipe;
  if (!listed.out?.length) return null;
  const canonical = ['recipe-tree-semantic-v1;'];
  appendIdentityField(canonical, categoryId);
  appendIdentitySlots(canonical, 'inputs', inputsAsListedByJei(categoryId, listed));
  appendIdentitySlots(canonical, 'outputs', listed.out);
  return `${categoryId}|semantic-v1:${await sha256Hex(canonical.join(''))}`;
}

function aspectSourceName(
  categoryId: string,
  page: AspectPage,
  source: SlotEntry,
): Promise<string | null> {
  return portableRecipeKey(categoryId, {in: [[source]], out: page.out});
}

const aspectSourceNames = new WeakMap<AspectPage, Promise<ReadonlyMap<string, string>>>();

/**
 * The names the game gives each item of an aspect page, with the item. The 1.12 viewer has the
 * player pick one of them first, and calls the recipe as if that item were alone on the page.
 */
function aspectSourcesByName(
  categoryId: string,
  page: AspectPage,
): Promise<ReadonlyMap<string, string>> {
  let names = aspectSourceNames.get(page);
  if (!names) {
    names = Promise.all(
      [...page.in, ...page.cat]
        .flat()
        .map(async source => [(await aspectSourceName(categoryId, page, source))!, source[0]] as const),
    ).then(entries => new Map(entries));
    aspectSourceNames.set(page, names);
  }
  return names;
}

/** The choice that is part of the name the game gave a recipe, if it is such a name. */
export async function selectionsInRecipeName(
  categoryId: string,
  recipe: Recipe,
  name: string,
): Promise<IngredientSelections | undefined> {
  if (!recipe.aspectPage) return undefined;
  const source = (await aspectSourcesByName(categoryId, recipe.aspectPage)).get(name);
  return source === undefined ? undefined : {[source]: source};
}

/** How a recipe is written down for other devices and the game. */
export interface PortableRecipe {
  recipeKey: string;
  ingredientSelections?: IngredientSelections;
}

/**
 * The name to write for a recipe and the choices made in it; null when it has no stable name. An
 * aspect gets the name the game gives the item in use, which is the only one the game knows. That
 * name says which item it is, so the choice is not written a second time.
 */
export async function portableRecipe(
  categoryId: string,
  recipe: Recipe,
  selections?: IngredientSelections,
): Promise<PortableRecipe | null> {
  const page = recipe.aspectPage;
  const recipeKey = page
    ? await aspectSourceName(categoryId, page, aspectSourceInUse(page, recipe, selections))
    : await portableRecipeKey(categoryId, recipe);
  if (!recipeKey) return null;
  return {
    recipeKey,
    ...(!page && selections && Object.keys(selections).length > 0
      ? {ingredientSelections: {...selections}}
      : {}),
  };
}

const EMC_CATEGORY = 'projecte:emc_transmutation';
const EMC_RECIPE_PREFIX = 'projecte:emc/';

/**
 * Every name a shared tree may use for a recipe. There is one, except for ProjectE recipes, which
 * the 1.12 viewer synthesized outside JEI and wrote without the category of their exported id, and
 * for aspects, which it names after the item they are taken from.
 */
export async function portableRecipeNames(categoryId: string, recipe: Recipe): Promise<string[]> {
  const key = await portableRecipeKey(categoryId, recipe);
  return [
    ...(key ? [key] : []),
    ...(categoryId === EMC_CATEGORY && recipe.id?.startsWith(EMC_RECIPE_PREFIX)
      ? [recipe.id]
      : []),
    ...(recipe.aspectPage
      ? (await aspectSourcesByName(categoryId, recipe.aspectPage)).keys()
      : []),
  ];
}

/** Whether any recipe of a category can have this name, which is known without loading one. */
export function portableRecipeNameFitsCategory(name: string, categoryId: string): boolean {
  return (
    name.startsWith(`${categoryId}|`) ||
    (categoryId === EMC_CATEGORY && name.startsWith(EMC_RECIPE_PREFIX))
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function boundedString(value: unknown, max = 512): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function parseRecipeRef(value: unknown): RecipeRef | undefined {
  if (value === undefined) return undefined;
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    value.some(part => !Number.isSafeInteger(part) || part < 0)
  ) {
    throw new Error('A shared recipe has an invalid web reference.');
  }
  return [value[0], value[1]];
}

function parseSelections(value: unknown): PortableTreeSelection[] {
  if (!Array.isArray(value) || value.length > 2048) {
    throw new Error('The shared tree has too many selections.');
  }
  return value.map((entry, index) => {
    if (
      !isRecord(entry) ||
      !boundedString(entry.itemKey) ||
      !Array.isArray(entry.path) ||
      entry.path.length > 64 ||
      entry.path.some(segment => !Number.isSafeInteger(segment) || segment < 0 || segment > 4096) ||
      !isRecord(entry.source) ||
      (entry.deferred !== undefined && entry.deferred !== true)
    ) {
      throw new Error(`Shared tree selection ${index + 1} is invalid.`);
    }
    const source = entry.source;
    let parsedSource: PortableTreeSource;
    if (source.kind === 'recipe' && boundedString(source.recipeKey, 1024)) {
      const ref = parseRecipeRef(source.ref);
      const selections = source.ingredientSelections;
      if (
        (source.allowFluidTransfer !== undefined && source.allowFluidTransfer !== true) ||
        (selections !== undefined &&
          (!isRecord(selections) ||
            Object.keys(selections).length > 256 ||
            Object.entries(selections).some(
              ([key, selected]) => !boundedString(key) || !boundedString(selected),
            )))
      ) {
        throw new Error(`Shared recipe selection ${index + 1} is invalid.`);
      }
      parsedSource = {
        kind: 'recipe',
        recipeKey: source.recipeKey,
        ...(ref ? {ref} : {}),
        ...(source.allowFluidTransfer === true ? {allowFluidTransfer: true as const} : {}),
        ...(selections ? {ingredientSelections: {...selections} as IngredientSelections} : {}),
      };
    } else if (source.kind === 'mob' && boundedString(source.mobId)) {
      parsedSource = {kind: 'mob', mobId: source.mobId};
    } else if (source.kind === 'block' && boundedString(source.blockKey)) {
      parsedSource = {kind: 'block', blockKey: source.blockKey};
    } else {
      throw new Error(`Shared tree selection ${index + 1} has an unsupported source.`);
    }
    return {
      path: [...entry.path] as number[],
      itemKey: entry.itemKey,
      source: parsedSource,
      ...(entry.deferred === true ? {deferred: true as const} : {}),
    };
  });
}

export function parsePortableTree(raw: string): PortableRecipeTree {
  if (new TextEncoder().encode(raw).byteLength > MAX_PORTABLE_TREE_BYTES) {
    throw new Error('The shared tree is larger than the 1 MiB import limit.');
  }
  const value = JSON.parse(raw) as unknown;
  if (
    !isRecord(value) ||
    value.format !== PORTABLE_TREE_FORMAT ||
    value.version !== PORTABLE_TREE_VERSION ||
    !boundedString(value.createdAt, 64) ||
    Number.isNaN(Date.parse(value.createdAt)) ||
    !isRecord(value.pack) ||
    !boundedString(value.pack.minecraftVersion, 40) ||
    !boundedString(value.rootKey) ||
    (value.direction !== 'inputs' && value.direction !== 'outputs')
  ) {
    throw new Error('This is not a supported Minecraft Recipe Tree share.');
  }
  const pack = value.pack;
  const optionalPackFields = ['name', 'version', 'slug', 'publicationId'] as const;
  for (const field of optionalPackFields) {
    if (pack[field] !== undefined && !boundedString(pack[field], 160)) {
      throw new Error(`The shared tree has an invalid pack ${field}.`);
    }
  }
  let productionPlan: GraphSession['productionPlan'];
  if (value.productionPlan !== undefined) {
    const plan = value.productionPlan;
    if (
      !isRecord(plan) ||
      typeof plan.amount !== 'number' ||
      !Number.isFinite(plan.amount) ||
      plan.amount <= 0 ||
      plan.amount > 1_000_000_000_000 ||
      typeof plan.windowSeconds !== 'number' ||
      !Number.isFinite(plan.windowSeconds) ||
      plan.windowSeconds <= 0 ||
      (plan.cycleSeconds !== undefined &&
        (typeof plan.cycleSeconds !== 'number' ||
          !Number.isFinite(plan.cycleSeconds) ||
          plan.cycleSeconds <= 0))
    ) {
      throw new Error('The shared tree has an invalid production plan.');
    }
    productionPlan = {
      amount: plan.amount,
      windowSeconds: plan.windowSeconds,
      ...(typeof plan.cycleSeconds === 'number' ? {cycleSeconds: plan.cycleSeconds} : {}),
    };
  }
  return {
    format: PORTABLE_TREE_FORMAT,
    version: PORTABLE_TREE_VERSION,
    createdAt: value.createdAt,
    pack: {
      minecraftVersion: pack.minecraftVersion,
      ...Object.fromEntries(
        optionalPackFields
          .filter(field => pack[field] !== undefined)
          .map(field => [field, pack[field]]),
      ),
    },
    rootKey: value.rootKey,
    direction: value.direction,
    ...(productionPlan ? {productionPlan} : {}),
    selections: parseSelections(value.selections),
  } as PortableRecipeTree;
}

/** Refuse to resolve stable recipe IDs against a different selected pack release. */
export function assertPortableTreePackMatches(
  share: PortableRecipeTree,
  descriptor: Pick<
    DatasetDescriptor,
    'minecraftVersion' | 'displayName' | 'packVersion' | 'slug' | 'publicationId'
  >,
): void {
  if (share.pack.minecraftVersion !== descriptor.minecraftVersion) {
    throw new Error(
      `This history is for Minecraft ${share.pack.minecraftVersion}; the selected pack uses ${descriptor.minecraftVersion}.`,
    );
  }
  if (share.pack.name !== undefined && !samePackName(share.pack.name, descriptor.displayName)) {
    throw new Error(
      `This history is for ${share.pack.name}; the selected pack is ${descriptor.displayName}. Select the matching pack before opening it.`,
    );
  }
  if (
    share.pack.publicationId !== undefined &&
    share.pack.publicationId !== descriptor.publicationId
  ) {
    throw new Error(
      `This history belongs to a different publication of ${share.pack.name ?? 'the pack'}. Select its matching pack version before opening it.`,
    );
  }
  if (share.pack.slug !== undefined && share.pack.slug !== descriptor.slug) {
    throw new Error(
      `This history is for ${share.pack.name ?? share.pack.slug}; select that pack before opening it.`,
    );
  }
  if (share.pack.version !== undefined && share.pack.version !== descriptor.packVersion) {
    throw new Error(
      `This history is for pack version ${share.pack.version}; the selected ${descriptor.displayName} publication is ${descriptor.packVersion}.`,
    );
  }
}

/**
 * An account-synced tree outlives the publication it was built against, and a tree built in game
 * never names a publication at all. Such a tree belongs to the selected pack when its Minecraft
 * version matches and it names no different pack.
 */
export function portableTreeBelongsToPack(
  pack: {minecraftVersion: string; name?: string | null; slug?: string | null},
  descriptor: Pick<DatasetDescriptor, 'minecraftVersion' | 'displayName' | 'slug'>,
): boolean {
  if (pack.minecraftVersion !== descriptor.minecraftVersion) return false;
  if (pack.slug != null && pack.slug !== descriptor.slug) return false;
  return pack.name == null || samePackName(pack.name, descriptor.displayName);
}

/**
 * Re-target a synced tree at the selected publication of the same pack. Recipes are then resolved
 * by their stable `recipeKey`; the per-publication `ref` fast path is dropped because its indexes
 * are meaningless in any other publication. A tree for another pack is returned unchanged so the
 * normal pack check reports it.
 */
export function rebaseSyncedPortableTree(
  share: PortableRecipeTree,
  descriptor: Pick<
    DatasetDescriptor,
    'minecraftVersion' | 'displayName' | 'packVersion' | 'slug' | 'publicationId'
  >,
): PortableRecipeTree {
  if (!portableTreeBelongsToPack(share.pack, descriptor)) return share;
  const samePublication =
    share.pack.publicationId === descriptor.publicationId &&
    (share.pack.version === undefined || share.pack.version === descriptor.packVersion);
  if (samePublication) return share;
  return {
    ...share,
    pack: {
      minecraftVersion: share.pack.minecraftVersion,
      ...(share.pack.name !== undefined ? {name: share.pack.name} : {}),
      ...(share.pack.slug !== undefined ? {slug: share.pack.slug} : {}),
    },
    selections: share.selections.map(selection => {
      if (selection.source.kind !== 'recipe' || selection.source.ref === undefined) return selection;
      const {ref: _ref, ...source} = selection.source;
      return {...selection, source};
    }),
  };
}

function portableSource(
  source: StoredGraphSource,
  recipes: ReadonlyMap<StoredGraphSource, PortableRecipe>,
): PortableTreeSource {
  if (source.kind !== 'recipe') return {...source};
  const recipe = recipes.get(source);
  if (!recipe) {
    throw new Error(`Recipe ${source.ref.join(':')} has no stable JEI identity and cannot be shared cross-platform.`);
  }
  return {
    kind: 'recipe',
    ref: [...source.ref],
    ...(source.allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
    ...recipe,
  };
}

/** Names every recipe of a tree and writes it down for other devices and the game. */
export async function exportPortableTree(
  session: GraphSession,
  descriptor: DatasetDescriptor,
  {
    categories,
    getRecipes,
  }: {
    categories: readonly Category[];
    getRecipes(refs: readonly RecipeRef[]): Promise<Recipe[]>;
  },
): Promise<PortableRecipeTree> {
  const refs = new Map(
    session.selections.flatMap(({source}) =>
      source.kind === 'recipe' ? [[recipeRefKey(source.ref), source.ref] as const] : [],
    ),
  );
  const loaded = await getRecipes([...refs.values()]);
  const byRef = new Map([...refs.keys()].map((key, index) => [key, loaded[index]]));
  // A large tree repeats the same recipes many times, and a name is a hash of the whole recipe.
  const known = new Map<string, Promise<PortableRecipe | null>>();
  const recipes = new Map<StoredGraphSource, PortableRecipe>();
  for (const {source} of session.selections) {
    if (source.kind !== 'recipe') continue;
    const category = categories[source.ref[0]];
    const recipe = byRef.get(recipeRefKey(source.ref));
    if (!category || !recipe) continue;
    const use = JSON.stringify([source.ref, source.ingredientSelections]);
    let named = known.get(use);
    if (!named) {
      named = portableRecipe(category.id, recipe, source.ingredientSelections);
      known.set(use, named);
    }
    const portable = await named;
    if (portable) recipes.set(source, portable);
  }
  return buildPortableTree(session, descriptor, recipes);
}

export function buildPortableTree(
  session: GraphSession,
  descriptor: DatasetDescriptor,
  recipes: ReadonlyMap<StoredGraphSource, PortableRecipe>,
  createdAt = new Date().toISOString(),
): PortableRecipeTree {
  return {
    format: PORTABLE_TREE_FORMAT,
    version: PORTABLE_TREE_VERSION,
    createdAt,
    pack: {
      minecraftVersion: descriptor.minecraftVersion,
      name: descriptor.displayName,
      version: descriptor.packVersion,
      slug: descriptor.slug,
      publicationId: descriptor.publicationId,
    },
    rootKey: session.rootKey,
    direction: session.direction,
    ...(session.productionPlan ? {productionPlan: {...session.productionPlan}} : {}),
    selections: session.selections.map(selection => ({
      path: [...selection.path],
      itemKey: selection.itemKey,
      source: portableSource(selection.source, recipes),
      ...(selection.deferred ? {deferred: true as const} : {}),
    })),
  };
}
