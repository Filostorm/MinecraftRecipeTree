import {useCallback, useEffect, useRef, type MutableRefObject} from 'react';
import type {DatasetDescriptor} from '../data/datasetCatalog';
import type {Category, Recipe, RecipeIndex, RecipeRef} from '../types';
import type {ChoiceValue, PackIdentity} from '../sync/recordSyncEngine';
import {useTreeSync} from '../sync/TreeSyncContext';
import {
  portableRecipeKey,
  portableRecipeNameFitsCategory,
  portableRecipeNames,
  selectionsInRecipeName,
} from './portableTree';
import type {PreferredSource, PreferredSources} from './preferredSources';

/**
 * Keeps the recipe chosen for each item in step with the account.
 *
 * The account names a recipe by its stable cross-platform key, the same one portable trees and the
 * Minecraft mods use; this device stores it as an index into the open publication. Choices are
 * converted both ways here, because only a screen with the pack loaded can do that.
 */

interface ChoiceData {
  descriptor: DatasetDescriptor;
  categories: readonly Category[];
  index: RecipeIndex;
  getRecipes(refs: readonly RecipeRef[]): Promise<Recipe[]>;
}

export function choicePack(descriptor: DatasetDescriptor): PackIdentity {
  return {minecraftVersion: descriptor.minecraftVersion, name: descriptor.displayName};
}

function choiceScope(descriptor: DatasetDescriptor): string {
  return `${descriptor.slug}:${descriptor.publicationId}`;
}

/** The account form of a choice; null when the recipe has no stable identity to share. */
export async function stableChoiceValue(
  source: PreferredSource,
  data: Pick<ChoiceData, 'categories' | 'getRecipes'>,
): Promise<ChoiceValue | null> {
  if (source.t === 'mob') return {kind: 'mob', mobId: source.mobId};
  if (source.t === 'block') return {kind: 'block', blockKey: source.blockKey};
  const category = data.categories[source.ref[0]];
  const [recipe] = await data.getRecipes([source.ref]);
  if (!category || !recipe) return null;
  const recipeKey = await portableRecipeKey(category.id, recipe);
  if (!recipeKey) return null;
  return {
    kind: 'recipe',
    recipeKey,
    ...(source.allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
    ...(source.ingredientSelections && Object.keys(source.ingredientSelections).length > 0
      ? {ingredientSelections: {...source.ingredientSelections}}
      : {}),
  };
}

/** The open publication's form of an account choice; null when this pack lacks that recipe. */
export async function resolveChoiceValue(
  itemKey: string,
  value: ChoiceValue,
  data: Pick<ChoiceData, 'categories' | 'getRecipes' | 'index'>,
): Promise<PreferredSource | null> {
  if (value.kind === 'mob') return {t: 'mob', mobId: value.mobId};
  if (value.kind === 'block') return {t: 'block', blockKey: value.blockKey};
  // The name says which category to look in, so an item with recipes everywhere needs few of them.
  const refs = (data.index[itemKey]?.p ?? []).filter(([categoryIndex]) => {
    const category = data.categories[categoryIndex];
    return category !== undefined && portableRecipeNameFitsCategory(value.recipeKey, category.id);
  });
  if (refs.length === 0) return null;
  const recipes = await data.getRecipes(refs);
  for (const [position, [categoryIndex, recipeIndex]] of refs.entries()) {
    const names = await portableRecipeNames(data.categories[categoryIndex].id, recipes[position]);
    if (!names.includes(value.recipeKey)) continue;
    const selections =
      (await selectionsInRecipeName(
        data.categories[categoryIndex].id,
        recipes[position],
        value.recipeKey,
      )) ?? value.ingredientSelections;
    return {
      t: 'recipe',
      ref: [categoryIndex, recipeIndex],
      ...(value.allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
      ...(selections ? {ingredientSelections: {...selections}} : {}),
    };
  }
  return null;
}

export function samePreferredSource(
  left: PreferredSource | undefined,
  right: PreferredSource | undefined,
): boolean {
  if (!left || !right) return left === right;
  if (left.t === 'recipe' && right.t === 'recipe') {
    return (
      left.ref[0] === right.ref[0] &&
      left.ref[1] === right.ref[1] &&
      !!left.allowFluidTransfer === !!right.allowFluidTransfer &&
      JSON.stringify(left.ingredientSelections ?? {}) === JSON.stringify(right.ingredientSelections ?? {})
    );
  }
  if (left.t === 'mob' && right.t === 'mob') return left.mobId === right.mobId;
  return left.t === 'block' && right.t === 'block' && left.blockKey === right.blockKey;
}

export function useRecipeChoiceSync(options: {
  data: ChoiceData;
  isActive: boolean;
  preferredSourcesRef: MutableRefObject<PreferredSources>;
  isAvailable(itemKey: string, source: PreferredSource): boolean;
  /** Apply choices from the account to this screen and its saved preferences. */
  applySynced(changes: ReadonlyArray<readonly [string, PreferredSource | null]>): void;
}): {reportLocal(itemKey: string, source: PreferredSource | null): void} {
  const {data, isActive, preferredSourcesRef, isAvailable, applySynced} = options;
  const sync = useTreeSync();
  const {recordEngine, choicesVersion, enabled} = sync;
  const latest = useRef({data, isAvailable, applySynced});
  latest.current = {data, isAvailable, applySynced};

  useEffect(() => {
    if (!enabled || !isActive) return;
    const engine = recordEngine();
    if (!engine) return;
    let cancelled = false;
    void (async () => {
      const {data: current, isAvailable: available} = latest.current;
      const pack = choicePack(current.descriptor);
      const scope = choiceScope(current.descriptor);
      const local = preferredSourcesRef.current;
      // The first time this publication meets the account, choices made before signing in go up;
      // where the account already has a choice for the item, the account's wins below.
      if (!engine.scopeKnown(scope)) {
        for (const [itemKey, source] of Object.entries(local)) {
          if (engine.hasChoice(pack, itemKey) || !available(itemKey, source)) continue;
          const value = await stableChoiceValue(source, current).catch(error => {
            console.warn('A recipe choice could not be prepared for account sync.', {itemKey, error});
            return null;
          });
          if (cancelled) return;
          if (value) engine.noteChoice(pack, itemKey, value);
        }
      }
      const applied: Array<[string, number]> = [];
      const changes: Array<[string, PreferredSource | null]> = [];
      for (const choice of engine.choicesForPack(pack)) {
        if (choice.revision <= engine.appliedRevision(scope, choice.itemKey)) continue;
        const mine = preferredSourcesRef.current[choice.itemKey];
        if (choice.value === null) {
          if (mine && !choice.mine) changes.push([choice.itemKey, null]);
          applied.push([choice.itemKey, choice.revision]);
          continue;
        }
        // Chosen on this device and already shown here; nothing to resolve.
        if (choice.mine && mine?.t === choice.value.kind) {
          applied.push([choice.itemKey, choice.revision]);
          continue;
        }
        const resolved = await resolveChoiceValue(choice.itemKey, choice.value, current).catch(error => {
          console.warn('A synced recipe choice could not be resolved in this pack.', {
            itemKey: choice.itemKey,
            error,
          });
          return null;
        });
        if (cancelled) return;
        if (resolved && available(choice.itemKey, resolved) && !samePreferredSource(mine, resolved)) {
          changes.push([choice.itemKey, resolved]);
        }
        // A recipe this publication lacks keeps this device's own choice; a later publication or
        // a later change on the account is tried again.
        applied.push([choice.itemKey, choice.revision]);
      }
      if (cancelled) return;
      if (changes.length > 0) latest.current.applySynced(changes);
      engine.markApplied(scope, applied);
    })().catch(error => {
      console.error('Synced recipe choices could not be applied.', error);
    });
    return () => {
      cancelled = true;
    };
  }, [
    choicesVersion,
    data.descriptor.publicationId,
    data.descriptor.slug,
    enabled,
    isActive,
    preferredSourcesRef,
    recordEngine,
  ]);

  const reportLocal = useCallback(
    (itemKey: string, source: PreferredSource | null) => {
      const engine = recordEngine();
      if (!engine) return;
      const current = latest.current.data;
      const pack = choicePack(current.descriptor);
      if (!source) {
        engine.noteChoice(pack, itemKey, null);
        return;
      }
      void stableChoiceValue(source, current)
        .then(value => {
          if (value) engine.noteChoice(pack, itemKey, value);
          else console.info('This recipe has no stable identity, so its choice stays on this device.', {itemKey});
        })
        .catch(error => {
          console.warn('A recipe choice could not be prepared for account sync.', {itemKey, error});
        });
    },
    [recordEngine],
  );

  return {reportLocal};
}
