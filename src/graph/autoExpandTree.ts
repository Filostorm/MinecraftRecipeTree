import type {ItemTreeNode} from './model';

export interface AutoExpandOptions {
  /** Ends the run between two sources once it returns false. */
  shouldContinue?: () => boolean;
  /** Awaited after every source, so the caller can redraw the tree and let the user act. */
  onStep?: () => void | Promise<void>;
  /**
   * Called for a node with no remembered recipe. Resolving false stops the run, which is what a
   * dismissed prompt means: the alternative is asking again for every remaining node. Whatever
   * attaches a source does so before resolving, and this walk reads it back off the node.
   */
  resolveMissingSource?: (node: ItemTreeNode) => Promise<boolean>;
}

/**
 * Expands remembered sources depth-first, waiting for each before following what it needs.
 * Resolves with the recipes this run added; branches that were already open are only walked.
 */
export async function autoExpandPreferredNodes<TChoice>(
  root: ItemTreeNode,
  preferredSourceFor: (node: ItemTreeNode) => TChoice | null,
  applyPreferredSource: (node: ItemTreeNode, choice: TChoice) => Promise<void>,
  {shouldContinue = () => true, onStep, resolveMissingSource}: AutoExpandOptions = {},
): Promise<ItemTreeNode[]> {
  const expandedRecipes: ItemTreeNode[] = [];
  const stack = [root];
  while (stack.length > 0 && shouldContinue()) {
    const node = stack.pop()!;
    if (!node.source) {
      if (node.loading || node.cyclic || node.deferredRecipeExpansion) continue;
      const preferred = preferredSourceFor(node);
      if (preferred) await applyPreferredSource(node, preferred);
      else if (!resolveMissingSource) continue;
      else if (!(await resolveMissingSource(node))) break;
      // Either way the source arrives by mutation, which the compiler cannot see.
      const attached = node.source as ItemTreeNode['source'];
      if (attached?.kind === 'recipe') expandedRecipes.push(node);
      await onStep?.();
    }
    const inputs = node.source?.inputs ?? [];
    for (let index = inputs.length - 1; index >= 0; index -= 1) stack.push(inputs[index]);
  }
  return expandedRecipes;
}
