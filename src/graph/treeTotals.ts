import {slotSummary, type SlotSummary} from '../data/slotSummary.ts';
import type {Recipe} from '../types.ts';
import {
  applyByproductCredits,
  ProducerBalances,
  type CommittedCredit,
  type InputBalance,
  type NodeByproductCoverage,
} from './byproductCredits.ts';
import type {DeferredRecipeSourceResolver} from './expansionOwnership.ts';
import type {ItemTreeNode, SourceTreeNode} from './model.ts';
import {orderRecipes, type RecipeOrder} from './recipeOrder.ts';
import {
  addTotal,
  treeTotalIdentity,
  type TreeTotal,
  type TreeTotalIdentitySource,
} from './treeTotalIdentity.ts';

export type {NodeByproductCoverage} from './byproductCredits.ts';
export {treeTotalIdentity, type TreeTotal} from './treeTotalIdentity.ts';

export interface TreeTotals {
  inputs: TreeTotal[];
  prerequisites: TreeTotal[];
  byproductCredits: TreeTotal[];
  byproducts: TreeTotal[];
}

export interface TreeCalculation extends TreeTotals {
  requiredByNode: Map<string, number | null>;
  byproductCoverageByNode: Map<string, NodeByproductCoverage>;
  /**
   * How much of each item the whole tree takes, by `treeTotalIdentity`, whether it is crafted or
   * gathered. Unlike the sum over the nodes it includes what is needed through a recipe that is
   * open elsewhere, and leaves out what byproducts supply.
   */
  neededByItem: ReadonlyMap<string, number | null>;
}

export interface TreeTotalsOptions {
  resolveDeferredRecipeSource?: DeferredRecipeSourceResolver;
}

/** For a tree that has nothing to add up, such as one that shows what an item is used for. */
export function emptyTreeCalculation(): TreeCalculation {
  return {
    inputs: [],
    prerequisites: [],
    byproductCredits: [],
    byproducts: [],
    requiredByNode: new Map(),
    byproductCoverageByNode: new Map(),
    neededByItem: new Map(),
  };
}

const warnedMissingTreeYields = new Set<string>();
const warnedStochasticTreeYields = new Set<string>();
const warnedStochasticByproducts = new Set<string>();
const warnedStochasticInputConsumption = new Set<string>();

/** Says something about a recipe the first time it comes up: totals are redone on every edit. */
function warnOnce(
  warned: Set<string>,
  source: SourceTreeNode,
  itemKey: string,
  message: string,
  details: object = {},
): void {
  const warningKey = `${source.ref?.[0] ?? 'unknown'}:${source.ref?.[1] ?? 'unknown'}:${itemKey}`;
  if (warned.has(warningKey)) return;
  warned.add(warningKey);
  console.warn(message, {recipe: source.ref, itemKey, ...details});
}

/**
 * What each recipe produces. Totals are recalculated on every edit and ask this of every expanded
 * recipe, while a loaded recipe never changes.
 */
const outputsByRecipe = new WeakMap<Recipe, readonly SlotSummary[]>();

function recipeOutputs(recipe: Recipe): readonly SlotSummary[] {
  let outputs = outputsByRecipe.get(recipe);
  if (!outputs) {
    outputs = slotSummary(recipe.out);
    outputsByRecipe.set(recipe, outputs);
  }
  return outputs;
}

/** A recipe run as often as it takes to make some of an item. */
interface RecipeRun {
  source: SourceTreeNode;
  outputs: readonly SlotSummary[];
  /** The output it is run for. */
  selected: SlotSummary | undefined;
  /** How many of that are used, rather than left over. */
  required: number | null;
  times: number | null;
}

function runRecipe(source: SourceTreeNode, itemKey: string, required: number | null): RecipeRun {
  const outputs = recipeOutputs(source.recipe!);
  const selected = outputs.find(
    output => output.key === itemKey || output.alternatives.includes(itemKey),
  );
  let outputYield: number | null;
  if (!selected) {
    warnOnce(
      warnedMissingTreeYields,
      source,
      itemKey,
      'Tree totals could not identify the selected item output; assuming a yield of one.',
    );
    outputYield = 1;
  } else if (selected.probability !== undefined) {
    warnOnce(
      warnedStochasticTreeYields,
      source,
      itemKey,
      'Tree totals cannot derive a guaranteed recipe count from a stochastic selected output; quantitative totals are intentionally unknown.',
      {probability: selected.probability},
    );
    outputYield = null;
  } else {
    outputYield = selected.amount;
  }
  // Every exported recipe represents a complete machine/crafting cycle. Fluids and custom
  // resources can have continuous quantities, but the recipe that produces them cannot be run
  // fractionally.
  const times =
    required == null || outputYield == null ? null : Math.ceil(required / outputYield);
  return {source, outputs, selected, required, times};
}

/** How many of an ingredient a run takes, or null when nobody can say. */
function ingredientRequirement({source, times}: RecipeRun, child: ItemTreeNode): number | null {
  if (!child.nonConsumed && child.consumptionProbability !== undefined) {
    warnOnce(
      warnedStochasticInputConsumption,
      source,
      child.key,
      'Tree totals cannot derive guaranteed material consumption from a stochastic input; quantitative consumption is intentionally unknown.',
      {probability: child.consumptionProbability},
    );
    return null;
  }
  if (child.amount == null || times == null) return null;
  if (!child.nonConsumed) return child.amount * times;
  return child.retentionMode === 'durability'
    ? child.amount * Math.ceil(times / Math.max(1, child.retentionUses ?? 1))
    : child.amount;
}

/** A tool or machine that is still there after any number of runs, so that one of it will do. */
const isReusable = (node: ItemTreeNode) =>
  node.nonConsumed === true && node.retentionMode !== 'durability';

function effectiveRequirement(node: ItemTreeNode, required: number | null): number | null {
  if (!isReusable(node) || !node.key.startsWith('item|')) return required;
  return required === 0 ? 0 : 1;
}

const asRecipe = (source: SourceTreeNode | undefined) =>
  source?.kind === 'recipe' && source.recipe ? source : undefined;

/** How many recipes are open in each place and everything below it. */
function countOpenRecipes(
  root: ItemTreeNode,
  openRecipeOf: (node: ItemTreeNode) => SourceTreeNode | undefined,
): Map<ItemTreeNode, number> {
  const nodes = [root];
  const parents = [-1];
  for (let index = 0; index < nodes.length; index += 1) {
    for (const child of openRecipeOf(nodes[index])?.inputs ?? []) {
      nodes.push(child);
      parents.push(index);
    }
  }
  const counts = nodes.map(node => (openRecipeOf(node) ? 1 : 0));
  for (let index = nodes.length - 1; index > 0; index -= 1) {
    counts[parents[index]] += counts[index];
  }
  return new Map(nodes.map((node, index) => [node, counts[index]]));
}

/** One unknown amount makes the sum unknown. */
const sumOf = (left: number | null, right: number | null) =>
  left === null || right === null ? null : left + right;

/** An item that did not come up yet has no amount, rather than an unknown one. */
function amountIn(amounts: ReadonlyMap<string, number | null>, id: string): number | null {
  const amount = amounts.get(id);
  return amount === undefined ? 0 : amount;
}

/** Whether `amount` goes beyond what is there, which an unknown amount always may. */
const isMoreThan = (amount: number | null, present: number | null) =>
  present !== null && (amount === null || amount > present);

/** What a tree takes and leaves over, added up while its recipes are gone through. */
class MaterialBalance {
  readonly inputs = new Map<string, TreeTotal>();
  readonly prerequisites = new Map<string, TreeTotal>();
  readonly byproducts = new Map<string, TreeTotal>();
  readonly inputBalances: InputBalance[] = [];
  readonly producers = new ProducerBalances();
  private readonly consumed = new Map<string, number | null>();
  /** Tools and machines, with the most of them that one place needs. */
  private readonly kept = new Map<string, number | null>();
  /** Those of them that are crafted, with how many the recipe was already run for. */
  private readonly made = new Map<string, number | null>();

  /** Takes down that a place needs an item, `times` over. */
  need(node: ItemTreeNode, required: number | null, times: number): void {
    const variants = node.variantCount ?? 1;
    if (isReusable(node)) {
      const id = treeTotalIdentity(node);
      const kept = amountIn(this.kept, id);
      const most = isMoreThan(required, kept) ? required : kept;
      this.kept.set(id, most);
      const more = most === null || kept === null ? null : most - kept;
      addTotal(this.prerequisites, node.key, more, variants, node.tag);
      return;
    }
    const amount = required === null ? null : required * times;
    this.changeConsumed(node, amount);
    if (node.nonConsumed) addTotal(this.prerequisites, node.key, amount, variants, node.tag);
  }

  /** The item is not crafted there, so it has to be gathered. */
  gather(node: ItemTreeNode, required: number | null, times: number, nodeId?: string): void {
    if (node.nonConsumed) return;
    const amount = required === null ? null : required * times;
    const variants = node.variantCount ?? 1;
    addTotal(this.inputs, node.key, amount, variants, node.tag);
    if (amount === null || amount <= 0) return;
    this.inputBalances.push({
      nodeId,
      key: node.key,
      tag: node.tag,
      alternatives: node.alternatives,
      variants,
      requiredAmount: amount,
      remainingAmount: amount,
    });
  }

  /**
   * How many of `times` places that craft an item there have to do so. A tool is made once,
   * however many recipes use it.
   */
  timesToMake(node: ItemTreeNode, required: number | null, times: number): number {
    if (!isReusable(node)) return times;
    const id = treeTotalIdentity(node);
    if (!isMoreThan(required, amountIn(this.made, id))) return 0;
    this.made.set(id, required);
    return 1;
  }

  /** Adds what a recipe leaves over when it is run `times` over. */
  leaveOver(
    {source, outputs, selected, required, times: runs}: RecipeRun,
    sourceId: string,
    times: number,
  ): void {
    for (const output of outputs) {
      const stochastic = output.probability !== undefined;
      if (stochastic && output !== selected) {
        warnOnce(
          warnedStochasticByproducts,
          source,
          output.key,
          'Stochastic byproduct credits are disabled because a guaranteed material balance cannot be derived.',
          {probability: output.probability},
        );
      }
      const used = output === selected ? required : 0;
      const amount =
        stochastic || output.amount == null || runs == null || used == null
          ? null
          : Math.max(0, output.amount * runs - used) * times;
      if (output === selected && (amount == null || amount <= 0)) continue;
      addTotal(this.byproducts, output.key, amount, output.variants, output.tag);
      this.producers.add({sourceId, ingredient: output, remainingAmount: amount});
    }
  }

  changeConsumed(item: TreeTotalIdentitySource, by: number | null): void {
    const id = treeTotalIdentity(item);
    this.consumed.set(id, sumOf(amountIn(this.consumed, id), by));
  }

  neededByItem(): Map<string, number | null> {
    const needed = new Map(this.consumed);
    for (const [id, amount] of this.kept) needed.set(id, sumOf(amountIn(needed, id), amount));
    return needed;
  }
}

const nonZero = (total: TreeTotal) => total.amount == null || total.amount > 0;

/**
 * Calculate the graph's material balance.
 *
 * Consumed leaf inputs are summed. Retained item prerequisites are normalized
 * to one reusable item per logical ingredient, while other retained resources
 * use their maximum simultaneous requirement. Optional byproduct credits reduce
 * only consumed inputs with the same exact logical ingredient identity.
 */
export function calculateTreeTotals(
  root: ItemTreeNode,
  useByproducts = false,
  {resolveDeferredRecipeSource}: TreeTotalsOptions = {},
): TreeCalculation {
  const balance = new MaterialBalance();
  const requiredByNode = new Map<string, number | null>();
  const committedCredits: CommittedCredit[] = [];

  const openRecipeOf = (node: ItemTreeNode) =>
    node.cyclic ? undefined : asRecipe(node.source ?? node.collapsedSource);
  const recipeOf = (node: ItemTreeNode) =>
    openRecipeOf(node) ??
    (node.deferredRecipeExpansion && !node.cyclic
      ? asRecipe(resolveDeferredRecipeSource?.(node))
      : undefined);

  /**
   * What is asked of recipes that are open in another place: each amount, and how often. Following
   * every such place through all the recipes below it instead would take one trip for every way
   * through the tree, and there can be billions of those.
   */
  const asked = new Map<SourceTreeNode, {itemKey: string; amounts: Map<number | null, number>}>();
  const askElsewhere = (
    source: SourceTreeNode,
    itemKey: string,
    required: number | null,
    times: number,
  ) => {
    let request = asked.get(source);
    if (!request) {
      request = {itemKey, amounts: new Map()};
      asked.set(source, request);
    }
    request.amounts.set(required, (request.amounts.get(required) ?? 0) + times);
  };
  let knownOrder: RecipeOrder | undefined;
  const recipeOrder = () => (knownOrder ??= orderRecipes(root, recipeOf));

  type VisitFrame =
    | {
        phase: 'enter';
        node: ItemTreeNode;
        required: number | null;
        /** Before what byproducts were chosen to supply. */
        gross: number | null;
        /** Not so below a tool that another place already makes. */
        counts: boolean;
      }
    | {phase: 'exit'; run: RecipeRun};
  const stack: VisitFrame[] = [];
  /**
   * Places that craft a tool. Only one of them counts, and that is the one with the most recipes
   * open below it, so they wait in the slot of that number until everything else is done.
   */
  const toolPlaces: {node: ItemTreeNode; required: number | null}[][] = [];
  let knownOpenBelow: ReadonlyMap<ItemTreeNode, number> | undefined;
  const openBelow = (node: ItemTreeNode) =>
    (knownOpenBelow ??= countOpenRecipes(root, openRecipeOf)).get(node) ?? 0;

  /** Goes on to what an item is made of there. */
  const craft = (node: ItemTreeNode, required: number | null, counts: boolean) => {
    const source = openRecipeOf(node);
    if (!source) {
      if (counts) askElsewhere(recipeOf(node)!, node.key, required, 1);
      return;
    }
    const run = runRecipe(source, node.key, required);
    if (counts) stack.push({phase: 'exit', run});
    for (let index = source.inputs.length - 1; index >= 0; index -= 1) {
      const child = source.inputs[index];
      const gross = ingredientRequirement(run, child);
      const supplied =
        useByproducts && !child.nonConsumed ? child.byproductFulfillment?.creditedAmount ?? 0 : 0;
      stack.push({
        phase: 'enter',
        node: child,
        gross,
        required: gross == null ? null : gross - Math.min(gross, supplied),
        counts,
      });
    }
  };

  const visitAll = () => {
    while (stack.length > 0) {
      const frame = stack.pop()!;
      if (frame.phase === 'exit') {
        balance.leaveOver(frame.run, frame.run.source.id, 1);
        continue;
      }
      const {node, counts} = frame;
      const required = effectiveRequirement(node, frame.required);
      const gross = effectiveRequirement(node, frame.gross);
      requiredByNode.set(node.id, required);
      if (counts) balance.need(node, required, 1);
      if (
        counts &&
        useByproducts &&
        node.byproductFulfillment &&
        gross != null &&
        node.byproductFulfillment.creditedAmount > 0
      ) {
        committedCredits.push({
          node,
          requiredAmount: gross,
          intendedAmount: Math.min(gross, node.byproductFulfillment.creditedAmount),
          allocations: node.byproductFulfillment.allocations,
        });
      }

      const isCrafted =
        openRecipeOf(node) !== undefined ||
        (recipeOf(node) !== undefined && !recipeOrder().circular.has(node));
      if (!isCrafted) {
        if (counts) balance.gather(node, required, 1, node.id);
      } else if (counts && isReusable(node)) {
        (toolPlaces[openBelow(node)] ??= []).push({node, required});
      } else {
        craft(node, required, counts);
      }
    }
  };

  const target = root.productionPlan?.amount ?? (root.amount === undefined ? 1 : root.amount);
  stack.push({phase: 'enter', node: root, required: target, gross: target, counts: true});
  visitAll();
  // The largest first: the tools that turn up below one all have less open below them than it has.
  for (let size = toolPlaces.length - 1; size >= 0; size -= 1) {
    for (const {node, required} of toolPlaces[size] ?? []) {
      craft(node, required, balance.timesToMake(node, required, 1) > 0);
      visitAll();
    }
  }

  if (asked.size > 0) {
    const {recipes, circular} = recipeOrder();
    for (const source of recipes) {
      const request = asked.get(source);
      if (!request) continue;
      for (const [amount, times] of request.amounts) {
        const run = runRecipe(source, request.itemKey, amount);
        balance.leaveOver(run, `${source.id}.v`, times);
        for (const child of source.inputs) {
          const required = effectiveRequirement(child, ingredientRequirement(run, child));
          balance.need(child, required, times);
          const childSource = circular.has(child) ? undefined : recipeOf(child);
          if (!childSource) {
            balance.gather(child, required, times);
            continue;
          }
          const timesMade = balance.timesToMake(child, required, times);
          if (timesMade > 0) askElsewhere(childSource, child.key, required, timesMade);
        }
      }
    }
  }

  const {inputs, prerequisites, byproducts, inputBalances, producers} = balance;
  const {credits, coverageByNode} = useByproducts
    ? applyByproductCredits({
        inputs,
        byproducts,
        inputBalances,
        producers,
        committedCredits,
        adjustNeed: (item, by) => balance.changeConsumed(item, by),
      })
    : {credits: new Map<string, TreeTotal>(), coverageByNode: new Map()};

  return {
    inputs: [...inputs.values()].filter(nonZero),
    prerequisites: [...prerequisites.values()].filter(nonZero),
    byproductCredits: [...credits.values()].filter(nonZero),
    byproducts: [...byproducts.values()].filter(nonZero),
    requiredByNode,
    byproductCoverageByNode: coverageByNode,
    neededByItem: balance.neededByItem(),
  };
}

export function requiredAmountFor(
  node: ItemTreeNode,
  calculation: TreeCalculation,
): number | null {
  if (calculation.requiredByNode.has(node.id)) {
    return calculation.requiredByNode.get(node.id) ?? null;
  }
  return node.amount === undefined ? 1 : node.amount;
}
