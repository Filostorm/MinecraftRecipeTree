import type {ItemTreeNode, SourceTreeNode} from './model.ts';
import {isRecursiveItemNode} from './model.ts';

/**
 * Before a branch leaves the tree: give back whatever other ingredients were counting on getting
 * from its byproducts.
 */
export function releaseByproductFulfillments(root: ItemTreeNode, removedNode: ItemTreeNode): void {
  const removedSourceIds = new Set<string>();
  const removedStack = [removedNode];
  while (removedStack.length > 0) {
    const current = removedStack.pop()!;
    const source = current.source ?? current.collapsedSource;
    if (!source) continue;
    removedSourceIds.add(source.id);
    for (const child of source.inputs) removedStack.push(child);
  }
  if (removedSourceIds.size === 0) return;

  let releasedAmount = 0;
  const treeStack = [root];
  while (treeStack.length > 0) {
    const current = treeStack.pop()!;
    const fulfillment = current.byproductFulfillment;
    if (fulfillment) {
      const retainedAllocations = fulfillment.allocations.filter(allocation => {
        if (!removedSourceIds.has(allocation.producerSourceId)) return true;
        releasedAmount += allocation.amount;
        return false;
      });
      const retainedAmount = retainedAllocations.reduce(
        (sum, allocation) => sum + allocation.amount,
        0,
      );
      if (retainedAmount > 0) {
        current.byproductFulfillment = {
          creditedAmount: retainedAmount,
          allocations: retainedAllocations,
        };
      } else {
        current.byproductFulfillment = undefined;
      }
    }
    for (const child of (current.source ?? current.collapsedSource)?.inputs ?? []) treeStack.push(child);
  }
  if (releasedAmount > 0) {
    console.info('Byproduct fulfillment was released because its producing recipe left the tree.', {
      releasedAmount,
      removedProducerCount: removedSourceIds.size,
    });
  }
}

/** How many recipes are open or folded in the tree. */
export function recipeCount(root: ItemTreeNode): number {
  let count = 0;
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const source = node.source ?? node.collapsedSource;
    if (!source) continue;
    if (source.kind === 'recipe') count += 1;
    for (const input of source.inputs) stack.push(input);
  }
  return count;
}

/** The recipe that asks for this ingredient. */
export function parentRecipeSource(root: ItemTreeNode, target: ItemTreeNode): SourceTreeNode | null {
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop()!;
    const source = current.source ?? current.collapsedSource;
    if (!source) continue;
    if (source.inputs.includes(target)) return source;
    stack.push(...source.inputs);
  }
  return null;
}

/** An item inside its own recipe never opens again, or the tree would go on forever. */
export function blockRecursiveExpansion(node: ItemTreeNode, interaction: string): boolean {
  if (!isRecursiveItemNode(node)) return false;
  console.info('Recursive graph input expansion was blocked.', {
    nodeId: node.id,
    itemKey: node.key,
    interaction,
    ancestorDepth: node.ancestors.length,
  });
  return true;
}
