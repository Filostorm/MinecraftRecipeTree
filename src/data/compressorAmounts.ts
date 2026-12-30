import type {Category, Recipe, SlotEntry} from '../types.ts';
import type {DatasetDescriptor} from './datasetCatalog.ts';

/** So many recipes in a row that each take this many of their input. */
type Run = readonly [recipes: number, amount: number];

const NEUTRONIUM_COMPRESSOR = 'Avatitia.Compressor';
const QUANTUM_COMPRESSOR = 'extendedcrafting:compressor';

/**
 * How much the compressors take, which JEI only writes on the recipe or in its tooltip. Exports made
 * before the exporter asked for it say 1. These publications never change, so their recipes can be
 * told by their position; the amounts come from the scripts and settings of the same pack version,
 * and those of the Neutronium Compressor from the exported pictures.
 */
const AMOUNTS: Readonly<Record<string, Readonly<Record<string, readonly Run[]>>>> = {
  // MeatballCraft prerelease-0.18.6.4
  '6234e975aa2ae3c8651109533c09ef5cf67d4091d14e7cde4880ba3814f8637e': {
    [NEUTRONIUM_COMPRESSOR]: [
      [1, 100],
      [1, 22_050],
      [2, 23_850],
      [1, 24_750],
      [1, 22_050],
      [1, 23_850],
      [2, 22_950],
      [1, 23_850],
      [1, 22_050],
      [1, 22_950],
      [1, 21_150],
      [1, 22_050],
    ],
    [QUANTUM_COMPRESSOR]: [
      [34, 5_056],
      [4, 200],
      [1, 10_000],
      [1, 5_056],
      [1, 20_224],
      [1, 2_048],
      [53, 4_096],
      [1, 512],
      [1, 250],
      [2, 100],
      [1, 2_048],
      [1, 1_000],
      [22, 20_224],
      [1, 1_000],
      [1, 4_096],
      [1, 100_000],
      [1, 100],
      [1, 2_000],
      [1, 10_000],
      [1, 2_048],
      [1, 100],
      [1, 1_000],
      [1, 36],
      [1, 1_024],
      [117, 5_056],
    ],
  },
  // Multiblock Madness 3.2.3
  f38dac61a05a21c661b38398844d7d140627650f430f5b7b2bbee9c812b6a01e: {
    [QUANTUM_COMPRESSOR]: [[13, 1_000]],
  },
  // Multiblock Madness 2 1.0.0
  '2bd0bebe754d3889d401083517249b722869b802b31adc208598fe3bb41e1109': {
    [QUANTUM_COMPRESSOR]: [[19, 10_000]],
  },
};

function amountAt(runs: readonly Run[], recipeIndex: number): number | undefined {
  let end = 0;
  return runs.find(([recipes]) => recipeIndex < (end += recipes))?.[1];
}

function times(slot: SlotEntry[], amount: number): SlotEntry[] {
  return slot.map(([key, each, ...rest]) => [key, each * amount, ...rest] as SlotEntry);
}

/** Makes a compressor recipe of an older export ask for as much as the machine really takes. */
export function applyCompressorAmounts(
  recipe: Recipe,
  category: Pick<Category, 'id'>,
  recipeIndex: number,
  {publicationId}: Pick<DatasetDescriptor, 'publicationId'>,
): Recipe {
  const runs = AMOUNTS[publicationId]?.[category.id];
  const amount = runs && amountAt(runs, recipeIndex);
  if (!amount || !recipe.in?.length) return recipe;
  const [input, ...catalysts] = recipe.in;
  return {
    ...recipe,
    in: [times(input, amount)],
    // The Quantum Compressor gives its catalyst back.
    ...(catalysts.length > 0 ? {cat: [...catalysts, ...(recipe.cat ?? [])]} : {}),
  };
}

/**
 * The inputs of a compressor recipe as JEI lists them, one of each. Recipes without an id are named
 * after those, in the game as well as in older exports, so a tree finds them whatever they take.
 */
export function inputsAsListedByJei(categoryId: string, recipe: Recipe): SlotEntry[][] {
  const inputs = recipe.in ?? [];
  if (categoryId !== NEUTRONIUM_COMPRESSOR && categoryId !== QUANTUM_COMPRESSOR) return inputs;
  return [...inputs, ...(recipe.cat ?? [])].map(slot =>
    slot.map(([key, , ...rest]) => [key, 1, ...rest] as SlotEntry),
  );
}
