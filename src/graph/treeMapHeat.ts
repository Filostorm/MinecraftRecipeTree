import {isBulkIngredient} from '../data/ingredientQuantities.ts';

/**
 * What the colours of the tree map say: in how many places the tree uses an item, or whether it
 * has been gathered yet. How much of it is needed is what the sizes are for.
 */
export type HeatMode = 'uses' | 'gathered';

export interface HeatScale {
  /** The least that counts as each step. */
  steps: readonly number[];
  /** The most there is, which may be past the last step. */
  most: number;
}

/** From gentle to steep, for a tree of a few recipes up to one of thousands. */
const HEAT_STEPS: readonly (readonly number[])[] = [
  [1, 2, 3, 4, 5, 6, 7],
  [1, 2, 3, 4, 6, 8, 12],
  [1, 2, 4, 8, 15, 25, 40],
  [1, 3, 8, 20, 50, 120, 300],
  [1, 5, 25, 100, 500, 2000, 10_000],
];
/** The hottest colour is for what stands out, so at most this share of the items may reach it. */
const HOTTEST_SHARE = 0.1;

/** The gentlest scale that keeps the hottest colour rare, without steps that nothing reaches. */
export function heatScaleFor(uses: readonly number[]): HeatScale {
  const most = uses.reduce((largest, count) => Math.max(largest, count), 1);
  const allowed = uses.length * HOTTEST_SHARE;
  const steps =
    HEAT_STEPS.find(candidate => {
      const hottest = candidate[candidate.length - 1];
      return uses.filter(count => count >= hottest).length <= allowed;
    }) ?? HEAT_STEPS[HEAT_STEPS.length - 1];
  return {steps: steps.filter(least => least <= most), most};
}

/** Which step a number of uses belongs to. */
export function heatStep({steps}: HeatScale, uses: number): number {
  let step = 0;
  while (step + 1 < steps.length && uses >= steps[step + 1]) step += 1;
  return step;
}

/** The number a step starts at, as the legend shows it. */
export function heatStepLabel({steps, most}: HeatScale, step: number): string {
  const isOpenEnded = step === steps.length - 1 && most > steps[step];
  return `${steps[step].toLocaleString()}${isOpenEnded ? '+' : ''}`;
}

/** The colour of a step, and the one to write in on it. A short scale runs from cold to hot too. */
export function heatColor(
  {steps, ink}: HeatPalette,
  scale: HeatScale,
  step: number,
): {fill: string; ink: string} {
  const last = scale.steps.length - 1;
  const index = last === 0 ? 0 : Math.round((step * (steps.length - 1)) / last);
  return {fill: steps[index], ink: ink[index]};
}

/** Amounts of different things on one scale: a bucket of a fluid counts like one item. */
export function heatAmount(key: string, amount: number | null): number | null {
  return amount !== null && isBulkIngredient(key) ? amount / 1000 : amount;
}

/** The item needed most gets this many times the room of the one needed least. */
const LARGEST_TILE = 100;

/**
 * How much room to give each amount on the map. Up to a hundred times the smallest, that is simply
 * in proportion. Past it all of them grow more slowly, by one and the same power, so an item needed
 * by the hundred million is still the largest without squashing everything else.
 */
export function tileSizeFor(amounts: readonly number[]): (amount: number | null) => number {
  let least = Infinity;
  let most = 1;
  for (const amount of amounts) {
    // Less than one item or bucket is still something to go and get.
    least = Math.min(least, Math.max(1, amount));
    most = Math.max(most, amount);
  }
  const power =
    most > least * LARGEST_TILE ? Math.log(LARGEST_TILE) / Math.log(most / least) : 1;
  return amount => (amount === null ? 1 : Math.max(1, amount / least) ** power);
}

export interface HeatPalette {
  /** From cold to hot. */
  steps: readonly string[];
  /** The colour to write in on each step. */
  ink: readonly string[];
  /** Gathered, and supplied by what the tree makes anyway. */
  done: string;
  supplied: string;
}

/** Embers on slate: what is used once stays cool, what everything needs glows. */
const DARK_HEAT: HeatPalette = {
  steps: ['#34465f', '#584163', '#854150', '#ae4738', '#d76431', '#f2983f', '#ffd76f'],
  ink: ['#ffffff', '#ffffff', '#ffffff', '#ffffff', '#ffffff', '#14100c', '#14100c'],
  done: '#2f8a50',
  supplied: '#2f6ca8',
};

/** The same heat on paper, where it is the hot end that has to be dark to stand out. */
const LIGHT_HEAT: HeatPalette = {
  steps: ['#cad7e3', '#ecc68c', '#eaa854', '#dd8138', '#c4562d', '#9b3629', '#641d24'],
  ink: ['#1c252b', '#1c252b', '#1c252b', '#ffffff', '#ffffff', '#ffffff', '#ffffff'],
  done: '#4c9a62',
  supplied: '#6a9bc9',
};

export function heatPalette(light: boolean): HeatPalette {
  return light ? LIGHT_HEAT : DARK_HEAT;
}
