import type {ByproductAllocation, ItemTreeNode} from './model.ts';
import {
  addTotal,
  treeTotalIdentity,
  type TreeTotal,
  type TreeTotalIdentitySource,
} from './treeTotalIdentity.ts';

/** How much of what one place needs is supplied by what other recipes leave over. */
export interface NodeByproductCoverage {
  nodeId: string;
  key: string;
  requiredAmount: number;
  creditedAmount: number;
  remainingAmount: number;
  allocations: ByproductAllocation[];
}

/** Something that has to be gathered, unless a byproduct supplies it. */
export interface InputBalance {
  /** Left out for what is needed through a recipe that is open somewhere else in the tree. */
  nodeId?: string;
  key: string;
  tag?: string;
  alternatives?: string[];
  variants: number;
  requiredAmount: number;
  remainingAmount: number;
}

interface ProducerBalance {
  sourceId: string;
  ingredient: TreeTotalIdentitySource;
  totalIdentity: string;
  remainingAmount: number | null;
  /** Position in the tree's traversal, which decides whose surplus is spent first. */
  order: number;
}

/** A supply the user settled on before giving the place a recipe for the rest. */
export interface CommittedCredit {
  node: ItemTreeNode;
  requiredAmount: number;
  intendedAmount: number;
  allocations: ByproductAllocation[];
}

const warnedUnknownByproductBalances = new Set<string>();

function appendTo<T>(target: Map<string, T[]>, key: string, value: T): void {
  const values = target.get(key);
  if (values) values.push(value);
  else target.set(key, [value]);
}

function ingredientVariantCount(total: TreeTotalIdentitySource): number {
  return total.variants ?? total.variantCount ?? total.alternatives?.length ?? 1;
}

/**
 * Recipe outputs the tree has to spare, found by what they can stand in for. Looking through every
 * producer for every ingredient made a large tree's totals grow with the square of its size.
 */
export class ProducerBalances {
  private readonly byKey = new Map<string, ProducerBalance[]>();
  private readonly byTag = new Map<string, ProducerBalance[]>();
  private count = 0;

  add(producer: Pick<ProducerBalance, 'sourceId' | 'ingredient' | 'remainingAmount'>): void {
    const entry: ProducerBalance = {
      ...producer,
      totalIdentity: treeTotalIdentity(producer.ingredient),
      order: this.count,
    };
    this.count += 1;
    appendTo(this.byKey, entry.ingredient.key, entry);
    if (entry.ingredient.tag) appendTo(this.byTag, entry.ingredient.tag, entry);
  }

  /** Every producer whose output satisfies an ingredient, in the order the tree produced them. */
  matching(requested: TreeTotalIdentitySource): readonly ProducerBalance[] {
    if (!requested.tag || ingredientVariantCount(requested) <= 1) {
      return this.byKey.get(requested.key) ?? [];
    }
    const matches = new Set(this.byTag.get(requested.tag));
    for (const key of requested.alternatives ?? []) {
      for (const producer of this.byKey.get(key) ?? []) matches.add(producer);
    }
    return [...matches].sort((left, right) => left.order - right.order);
  }
}

function consumeProducerBalance(
  compatible: readonly ProducerBalance[],
  requestedAmount: number,
  preferredSourceId?: string,
): {
  consumed: number;
  allocations: ByproductAllocation[];
  consumedByTotal: Map<string, number>;
} {
  let remaining = requestedAmount;
  const allocations: ByproductAllocation[] = [];
  const consumedByTotal = new Map<string, number>();
  if (compatible.some(producer => producer.remainingAmount == null)) {
    return {consumed: 0, allocations, consumedByTotal};
  }
  const ordered = preferredSourceId
    ? [
        ...compatible.filter(producer => producer.sourceId === preferredSourceId),
        ...compatible.filter(producer => producer.sourceId !== preferredSourceId),
      ]
    : compatible;

  for (const producer of ordered) {
    if (remaining <= 0 || producer.remainingAmount == null || producer.remainingAmount <= 0) {
      continue;
    }
    const consumed = Math.min(remaining, producer.remainingAmount);
    producer.remainingAmount -= consumed;
    remaining -= consumed;
    allocations.push({producerSourceId: producer.sourceId, amount: consumed});
    consumedByTotal.set(
      producer.totalIdentity,
      (consumedByTotal.get(producer.totalIdentity) ?? 0) + consumed,
    );
  }
  return {
    consumed: requestedAmount - remaining,
    allocations,
    consumedByTotal,
  };
}

function subtractTotal(
  target: Map<string, TreeTotal>,
  logicalKey: string,
  amount: number,
): void {
  const total = target.get(logicalKey);
  if (!total || total.amount == null || total.amount < amount) {
    throw new Error(
      `Material balance for ${logicalKey} cannot subtract ${amount} from ${String(total?.amount)}.`,
    );
  }
  total.amount -= amount;
}

function subtractConsumedProducerTotals(
  byproducts: Map<string, TreeTotal>,
  consumedByTotal: Map<string, number>,
): void {
  for (const [logicalKey, amount] of consumedByTotal) {
    subtractTotal(byproducts, logicalKey, amount);
  }
}

function mergeCoverage(
  target: Map<string, NodeByproductCoverage>,
  balance: Omit<NodeByproductCoverage, 'remainingAmount'>,
): void {
  const current = target.get(balance.nodeId);
  const requiredAmount = current?.requiredAmount ?? balance.requiredAmount;
  const creditedAmount = (current?.creditedAmount ?? 0) + balance.creditedAmount;
  target.set(balance.nodeId, {
    nodeId: balance.nodeId,
    key: balance.key,
    requiredAmount,
    creditedAmount,
    remainingAmount: Math.max(0, requiredAmount - creditedAmount),
    allocations: [...(current?.allocations ?? []), ...balance.allocations],
  });
}

/** Spends what recipes leave over on what would otherwise have to be gathered. */
export function applyByproductCredits({
  inputs,
  byproducts,
  inputBalances,
  producers,
  committedCredits,
  adjustNeed,
}: {
  inputs: Map<string, TreeTotal>;
  byproducts: Map<string, TreeTotal>;
  inputBalances: InputBalance[];
  producers: ProducerBalances;
  committedCredits: readonly CommittedCredit[];
  /** Told how much more, or less, of an item the tree still needs because of a supply. */
  adjustNeed: (item: TreeTotalIdentitySource, by: number) => void;
}): {
  credits: Map<string, TreeTotal>;
  coverageByNode: Map<string, NodeByproductCoverage>;
} {
  const credits = new Map<string, TreeTotal>();
  const coverageByNode = new Map<string, NodeByproductCoverage>();

  for (const commitment of committedCredits) {
    const {node} = commitment;
    const compatibleProducers = producers.matching(node);
    let consumed = 0;
    const allocations: ByproductAllocation[] = [];
    for (const intendedAllocation of commitment.allocations) {
      const result = consumeProducerBalance(
        compatibleProducers,
        intendedAllocation.amount,
        intendedAllocation.producerSourceId,
      );
      consumed += result.consumed;
      allocations.push(...result.allocations);
      subtractConsumedProducerTotals(byproducts, result.consumedByTotal);
    }
    const unallocated = commitment.intendedAmount - consumed;
    if (unallocated > 0) {
      const result = consumeProducerBalance(compatibleProducers, unallocated);
      consumed += result.consumed;
      allocations.push(...result.allocations);
      subtractConsumedProducerTotals(byproducts, result.consumedByTotal);
    }

    if (consumed > 0) {
      addTotal(credits, node.key, consumed, node.variantCount ?? 1, node.tag);
      mergeCoverage(coverageByNode, {
        nodeId: node.id,
        key: node.key,
        requiredAmount: commitment.requiredAmount,
        creditedAmount: consumed,
        allocations,
      });
    }

    const missing = commitment.intendedAmount - consumed;
    if (missing > 0) {
      console.error(
        'A committed byproduct fulfillment lost some of its producing output; the missing amount was restored as an external input.',
        {
          nodeId: node.id,
          logicalIngredient: treeTotalIdentity(node),
          committedAmount: commitment.intendedAmount,
          availableAmount: consumed,
        },
      );
      addTotal(inputs, node.key, missing, node.variantCount ?? 1, node.tag);
      adjustNeed(node, missing);
      inputBalances.push({
        nodeId: node.id,
        key: node.key,
        tag: node.tag,
        alternatives: node.alternatives,
        variants: node.variantCount ?? 1,
        requiredAmount: missing,
        remainingAmount: missing,
      });
    }
  }

  for (const inputBalance of inputBalances) {
    const logicalKey = treeTotalIdentity(inputBalance);
    const input = inputs.get(logicalKey);
    const compatibleProducers = producers.matching(inputBalance);
    if (compatibleProducers.length === 0) continue;
    if (
      input?.amount == null ||
      compatibleProducers.some(producer => producer.remainingAmount == null)
    ) {
      if (!warnedUnknownByproductBalances.has(logicalKey)) {
        warnedUnknownByproductBalances.add(logicalKey);
        console.warn('Byproduct credit was not applied because its material balance is unknown.', {
          logicalIngredient: logicalKey,
          inputAmount: input?.amount,
          byproductAmounts: compatibleProducers.map(producer => producer.remainingAmount),
        });
      }
      continue;
    }
    const availableAmount = compatibleProducers.reduce(
      (sum, producer) => sum + (producer.remainingAmount ?? 0),
      0,
    );
    const creditedAmount = Math.min(inputBalance.remainingAmount, availableAmount);
    if (creditedAmount <= 0) continue;
    const result = consumeProducerBalance(compatibleProducers, creditedAmount);
    if (result.consumed !== creditedAmount) {
      throw new Error(
        `Byproduct producers for ${logicalKey} exposed ${result.consumed}; expected ${creditedAmount}.`,
      );
    }
    subtractTotal(inputs, logicalKey, creditedAmount);
    subtractConsumedProducerTotals(byproducts, result.consumedByTotal);
    adjustNeed(inputBalance, -creditedAmount);
    inputBalance.remainingAmount -= creditedAmount;
    addTotal(
      credits,
      inputBalance.key,
      creditedAmount,
      Math.max(
        inputBalance.variants,
        ...compatibleProducers.map(producer => ingredientVariantCount(producer.ingredient)),
      ),
      inputBalance.tag,
    );
    if (inputBalance.nodeId === undefined) continue;
    mergeCoverage(coverageByNode, {
      nodeId: inputBalance.nodeId,
      key: inputBalance.key,
      requiredAmount: inputBalance.requiredAmount,
      creditedAmount,
      allocations: result.allocations,
    });
  }
  return {credits, coverageByNode};
}
