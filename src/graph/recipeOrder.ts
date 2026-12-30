import type {ItemTreeNode, SourceTreeNode} from './model.ts';

/** Finds the recipe that makes a node, in whichever place of the tree it is open. */
export type RecipeOf = (node: ItemTreeNode) => SourceTreeNode | undefined;

export interface RecipeOrder {
  /** Every recipe of the tree, each of them before the ones that make its ingredients. */
  recipes: readonly SourceTreeNode[];
  /**
   * Places that lead back into a recipe they are part of, like the ingots a block is made of when
   * the ingots come from blocks. Their item has to come from outside the tree.
   */
  circular: ReadonlySet<ItemTreeNode>;
}

/** Goes through a tree in reading order, following each recipe wherever it is open. */
export function orderRecipes(root: ItemTreeNode, recipeOf: RecipeOf): RecipeOrder {
  const progress = new Map<SourceTreeNode, 'entered' | 'finished'>();
  const finished: SourceTreeNode[] = [];
  const circular = new Set<ItemTreeNode>();
  const open: {source: SourceTreeNode; next: number}[] = [];

  const enter = (node: ItemTreeNode) => {
    const source = recipeOf(node);
    if (!source) return;
    const state = progress.get(source);
    if (state === 'entered') circular.add(node);
    if (state) return;
    progress.set(source, 'entered');
    open.push({source, next: 0});
  };

  enter(root);
  while (open.length > 0) {
    const current = open[open.length - 1];
    const {inputs} = current.source;
    if (current.next < inputs.length) {
      current.next += 1;
      enter(inputs[current.next - 1]);
      continue;
    }
    open.pop();
    progress.set(current.source, 'finished');
    finished.push(current.source);
  }
  return {recipes: finished.reverse(), circular};
}
