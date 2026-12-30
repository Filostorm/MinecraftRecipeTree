import type {GraphDirection} from './direction';
import type {
  DeferredRecipeExpansion,
  ItemTreeNode,
  SourceTreeNode,
} from './model';

export function recipeExpansionIdentity(
  itemKey: string,
  direction: GraphDirection,
  expansion: Pick<DeferredRecipeExpansion, 'ref'>,
): string {
  return `${direction}:${itemKey}:${expansion.ref[0]}:${expansion.ref[1]}`;
}

/** An independent copy of a recipe choice, without fields it does not set. */
export function copyRecipeExpansion({
  ref,
  allowFluidTransfer,
  ingredientSelections,
}: Omit<DeferredRecipeExpansion, 'allowFluidTransfer'> & {
  allowFluidTransfer?: boolean;
}): DeferredRecipeExpansion {
  return {
    ref: [...ref],
    ...(allowFluidTransfer ? {allowFluidTransfer: true as const} : {}),
    ...(ingredientSelections ? {ingredientSelections: {...ingredientSelections}} : {}),
  };
}

export function recipeExpansionFromSource(
  source: SourceTreeNode | undefined,
): DeferredRecipeExpansion | null {
  if (source?.kind !== 'recipe' || !source.ref) return null;
  return copyRecipeExpansion({...source, ref: source.ref});
}

export function findRecipeExpansionOwner(
  root: ItemTreeNode | null,
  itemKey: string,
  direction: GraphDirection,
  expansion: Pick<DeferredRecipeExpansion, 'ref'>,
  excluded?: ItemTreeNode,
): ItemTreeNode | null {
  const [categoryIndex, recipeIndex] = expansion.ref;
  const stack = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const source = node.source ?? node.collapsedSource;
    if (
      node !== excluded &&
      node.key === itemKey &&
      source?.kind === 'recipe' &&
      source.ref?.[0] === categoryIndex &&
      source.ref[1] === recipeIndex
    ) {
      return node;
    }
    const children = source?.inputs ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return null;
}

export interface DuplicateRecipeExpansion {
  node: ItemTreeNode;
  expansion: DeferredRecipeExpansion;
}

/**
 * Finds later pre-order occurrences of an expanded recipe. Descendants of a
 * duplicate are skipped because collapsing that duplicate removes the entire
 * descendant subtree from the visible graph.
 */
export function duplicateRecipeExpansions(
  root: ItemTreeNode | null,
  direction: GraphDirection,
): DuplicateRecipeExpansion[] {
  const duplicates: DuplicateRecipeExpansion[] = [];
  const seen = new Set<string>();
  const stack = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const expansion = recipeExpansionFromSource(node.source ?? node.collapsedSource);
    if (expansion) {
      const identity = recipeExpansionIdentity(node.key, direction, expansion);
      if (seen.has(identity)) {
        duplicates.push({node, expansion});
        continue;
      }
      seen.add(identity);
    }
    const children = (node.source ?? node.collapsedSource)?.inputs ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return duplicates;
}

export function deferredRecipeExpansionNodes(root: ItemTreeNode | null): ItemTreeNode[] {
  const deferred: ItemTreeNode[] = [];
  const stack = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if (node.deferredRecipeExpansion) deferred.push(node);
    const children = (node.source ?? node.collapsedSource)?.inputs ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }
  return deferred;
}

/**
 * Where to open recipes again that are open nowhere anymore, because the branch that held them for
 * other places has left the tree: the first of those places, once for every recipe.
 */
export function orphanedRecipeExpansions(
  root: ItemTreeNode,
  direction: GraphDirection,
): DuplicateRecipeExpansion[] {
  const open = new Set<string>();
  const waiting = new Map<string, DuplicateRecipeExpansion>();
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const source = node.source ?? node.collapsedSource;
    const owned = recipeExpansionFromSource(source);
    if (owned) open.add(recipeExpansionIdentity(node.key, direction, owned));
    const expansion = node.deferredRecipeExpansion;
    if (expansion) {
      const identity = recipeExpansionIdentity(node.key, direction, expansion);
      if (!waiting.has(identity)) waiting.set(identity, {node, expansion});
    }
    const children = source?.inputs ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) stack.push(children[index]);
  }
  return [...waiting].filter(([identity]) => !open.has(identity)).map(([, orphan]) => orphan);
}

export type DeferredRecipeSourceResolver = (
  node: ItemTreeNode,
) => SourceTreeNode | undefined;

/**
 * Resolve a deferred expand-once occurrence to the visible recipe subtree that
 * owns the same expansion. Consumers can traverse that subtree virtually
 * without adding duplicate nodes to the rendered graph.
 */
export function createDeferredRecipeSourceResolver(
  root: ItemTreeNode | null,
  direction: GraphDirection,
): DeferredRecipeSourceResolver {
  const sourcesByIdentity = new Map<string, SourceTreeNode>();
  const stack = root ? [root] : [];
  while (stack.length > 0) {
    const node = stack.pop()!;
    const source = node.source ?? node.collapsedSource;
    const expansion = recipeExpansionFromSource(source);
    if (expansion && source) {
      const identity = recipeExpansionIdentity(node.key, direction, expansion);
      if (!sourcesByIdentity.has(identity)) {
        sourcesByIdentity.set(identity, source);
      }
    }
    const children = source?.inputs ?? [];
    for (let index = children.length - 1; index >= 0; index -= 1) {
      stack.push(children[index]);
    }
  }

  const reportedMissing = new Set<string>();
  return node => {
    const expansion = node.deferredRecipeExpansion;
    if (!expansion) return undefined;
    const identity = recipeExpansionIdentity(node.key, direction, expansion);
    const source = sourcesByIdentity.get(identity);
    if (!source && !reportedMissing.has(identity)) {
      reportedMissing.add(identity);
      // For a moment this is normal: a recipe moves to another place while it loads.
      console.info(
        'A recipe that several places share is not open; its item counts as an ingredient.',
        {
          nodeId: node.id,
          itemKey: node.key,
          recipeRef: expansion.ref,
          direction,
        },
      );
    }
    return source;
  };
}
