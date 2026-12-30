import {formatIngredientQuantity} from '../data/ingredientQuantities.ts';
import type {ItemTreeNode} from './model.ts';
import type {NodeByproductCoverage} from './treeTotals.ts';

/** A probability as people read it: 0.125 is "12.5". */
function percentOf(probability: number): string {
  return String(Math.round(probability * 10_000) / 100);
}

export function shortChance(probability: number | null): string {
  return probability === null ? '?' : `${percentOf(probability)}%`;
}

function spokenChance(probability: number | null | undefined, of: 'consume' | 'produce') {
  if (probability === undefined) return null;
  return `${probability === null ? 'unknown' : `${percentOf(probability)} percent`} ${of} chance`;
}

/** What a screen reader says about an item in the tree, the ways to act on it last. */
export function describeItemNode(
  node: ItemTreeNode,
  about: {
    name: string;
    requiredAmount: number | null;
    byproductCoverage?: NodeByproductCoverage;
    /** Said when there is no recipe to choose. */
    terminalLabel: string | null;
    deferredDuplicate: boolean;
  },
  actions: readonly (string | null | false)[],
): string {
  const {byproductCoverage: coverage} = about;
  const quantity = (amount: number | null) => formatIngredientQuantity(node.key, amount);
  return [
    about.name,
    `quantity ${quantity(about.requiredAmount)}`,
    about.terminalLabel,
    about.deferredDuplicate && 'recipe expanded elsewhere, tap to move expansion here',
    coverage &&
      (coverage.remainingAmount === 0
        ? `completed by byproduct ${quantity(coverage.creditedAmount)}`
        : `${quantity(coverage.creditedAmount)} supplied by byproduct, ` +
          `${quantity(coverage.remainingAmount)} still needed`),
    node.nonConsumed && 'tool or catalyst',
    spokenChance(node.consumptionProbability, 'consume'),
    spokenChance(node.productionProbability, 'produce'),
    ...actions,
  ]
    .filter(Boolean)
    .join(', ');
}

/** What tapping an item does. */
export function itemTapAction(tap: {
  isRoot: boolean;
  canChoose: boolean;
  byproductCoverage?: NodeByproductCoverage;
}): string | null {
  if (tap.isRoot) return 'open amount and recipe controls';
  if (tap.byproductCoverage?.remainingAmount === 0) return 'navigate to producing recipe';
  return tap.canChoose ? 'choose source' : null;
}
