import type {PickerGroupProgress, PickerOption} from '../components/PickerModal';
import {isRecipeVisibleForStages} from '../data/recipeStages';
import type {Recipe} from '../types';
import type {GraphDirection} from './direction';
import type {ProductionPlan} from './machineParallels';
import type {ItemTreeNode} from './model';
import type {RecipeSourceChoice, SourceChoice} from './sourceChoice';
import type {NodeByproductCoverage} from './treeTotals';

export interface PickerEntry {
  option: PickerOption;
  choice: SourceChoice;
  recipe?: Recipe;
}

/** What the open recipe picker is choosing for, and what it has loaded so far. */
export interface PickerState {
  requestId: number;
  direction: GraphDirection;
  title: string;
  standardEntries: PickerEntry[];
  fluidTransferEntries: PickerEntry[];
  showFluidTransfers: boolean;
  identifiedFluidTransferCount: number;
  remainingRecipeChoices: Record<string, RecipeSourceChoice[]>;
  recipeGroupProgress: Record<string, PickerGroupProgress>;
  target: ItemTreeNode;
  byproductCoverage?: NodeByproductCoverage;
  rememberSource: boolean;
  /** Goes for every place that asks for the item, whether or not the choice is remembered. */
  everywhere?: boolean;
  productionPlan?: ProductionPlan;
  collapsedGroupKeys: Set<string>;
}

/** The options to list: recipes of hidden stages and, unless asked for, fluid transfers are left out. */
export function visiblePickerEntries(
  picker: PickerState,
  hiddenRecipeStages: ReadonlySet<string>,
): PickerEntry[] {
  const visibleStandard = picker.standardEntries.filter(
    entry =>
      !entry.recipe ||
      isRecipeVisibleForStages(entry.recipe, hiddenRecipeStages),
  );
  if (!picker.showFluidTransfers) return visibleStandard;
  return [
    ...visibleStandard,
    ...picker.fluidTransferEntries.filter(
      entry =>
        !entry.recipe ||
        isRecipeVisibleForStages(entry.recipe, hiddenRecipeStages),
    ),
  ];
}

export function pickerRecipeStageCounts(picker: PickerState): {stage: string; count: number}[] {
  const counts = new Map<string, number>();
  for (const entry of [...picker.standardEntries, ...picker.fluidTransferEntries]) {
    const stage = entry.recipe?.stage;
    if (stage) counts.set(stage, (counts.get(stage) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([stage, count]) => ({stage, count}));
}
