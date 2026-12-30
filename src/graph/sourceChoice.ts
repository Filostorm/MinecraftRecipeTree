import type {IngredientSelections} from '../data/ingredientAlternativeSelection';
import type {DropStat, Mob, RecipeRef} from '../types';
import type {StoredGraphSource} from './graphSession';
import type {PreferredSource} from './preferredSources';

/** One way to obtain an item: craft it, kill for it, or mine for it. */
export type SourceChoice =
  | {
      t: 'recipe';
      ref: RecipeRef;
      allowFluidTransfer?: true;
      ingredientSelections?: IngredientSelections;
    }
  | {t: 'mob'; mob: Mob; stat: DropStat}
  | {t: 'block'; blockKey: string; stat: DropStat};

export type RecipeSourceChoice = Extract<SourceChoice, {t: 'recipe'}>;
/** A choice that needs no recipe: a mob to kill or a block to mine. */
export type DropSourceChoice = Exclude<SourceChoice, RecipeSourceChoice>;

export function recipeRefKey([categoryIndex, recipeIndex]: RecipeRef): string {
  return `${categoryIndex}:${recipeIndex}`;
}

export function preferredSourceFromChoice(choice: SourceChoice): PreferredSource {
  if (choice.t === 'recipe') {
    return {
      t: 'recipe',
      ref: choice.ref,
      ...(choice.allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
      ...(choice.ingredientSelections
        ? {ingredientSelections: {...choice.ingredientSelections}}
        : {}),
    };
  }
  if (choice.t === 'mob') return {t: 'mob', mobId: choice.mob.id};
  return {t: 'block', blockKey: choice.blockKey};
}

export function choiceMatchesPreference(
  choice: SourceChoice,
  preferred: PreferredSource,
): boolean {
  if (choice.t !== preferred.t) return false;
  if (choice.t === 'recipe' && preferred.t === 'recipe') {
    return recipeRefKey(choice.ref) === recipeRefKey(preferred.ref);
  }
  if (choice.t === 'mob' && preferred.t === 'mob') return choice.mob.id === preferred.mobId;
  return choice.t === 'block' && preferred.t === 'block' && choice.blockKey === preferred.blockKey;
}

/** The choice a saved tree made for a mob or block source, if the pack still offers it. */
export function storedDropChoice(
  choices: readonly SourceChoice[],
  source: Exclude<StoredGraphSource, {kind: 'recipe'}>,
): DropSourceChoice | undefined {
  return choices.find((choice): choice is DropSourceChoice =>
    source.kind === 'mob'
      ? choice.t === 'mob' && choice.mob.id === source.mobId
      : choice.t === 'block' && choice.blockKey === source.blockKey,
  );
}
