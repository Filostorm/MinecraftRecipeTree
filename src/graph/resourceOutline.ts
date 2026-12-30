import type {ItemTreeNode} from './model';
import type {NodeByproductCoverage} from './treeTotals.ts';

/**
 * The resources list as the shape of the tree rather than one flat total. An item whose recipe is
 * set holds the things that recipe needs, so it becomes a section; an item with no recipe is a
 * resource to go and get. Collapsing is not a second piece of state: a section is folded exactly
 * when its node is folded in the tree, so collapsing in either place collapses in both.
 */
export interface ResourceOutlineRow {
  nodeId: string;
  key: string;
  tag?: string;
  /** Nesting depth below the root, which the header shows separately. */
  depth: number;
  amount: number | null;
  /** Slot variants, which together with the tag decide whether this is a tag requirement. */
  variants: number;
  /** Its recipe is set and what that recipe needs is listed below it. */
  expanded: boolean;
  /** Its recipe is set but its subtree is folded away, here and in the tree alike. */
  collapsed: boolean;
  /**
   * What a byproduct of something else in the tree already supplies. The amount above is the gross
   * requirement, which does not move when byproducts are toggled -- this is what does, and what
   * makes the toggle change the list rather than only the setting.
   */
  byproductCredited: number;
  /** Fully supplied by byproducts: nothing here to go and get. */
  byproductCovered: boolean;
  /**
   * Consumed by the recipe that asked for it. A tool or a machine is not: it is needed once and
   * survives the craft. Reported so the row menu can say what the pack does with the item, and
   * deliberately not used to decide which list it belongs on -- that is the user's choice.
   */
  consumed: boolean;
  retentionMode?: 'reusable' | 'durability';
  /** Crafts one of these survives, when the pack says so.  */
  retentionUses?: number;
}

/** Every read of the tree builds its rows anew, so rows are compared by what they say. */
export function sameOutlineRow(left: ResourceOutlineRow, right: ResourceOutlineRow): boolean {
  const keys = Object.keys(left) as (keyof ResourceOutlineRow)[];
  return (
    keys.length === Object.keys(right).length && keys.every(key => left[key] === right[key])
  );
}

const OUTLINE_INDENT = 18;
/** How much of the screen the deepest row may give up to its indent. */
const OUTLINE_INDENT_SHARE = 0.3;

/** The indent per level: smaller where a deep tree would otherwise push its names off a phone. */
export function outlineIndentStep(rows: readonly ResourceOutlineRow[], width: number): number {
  const deepest = rows.reduce((depth, row) => Math.max(depth, row.depth), 1);
  return Math.min(OUTLINE_INDENT, Math.max(2, (width * OUTLINE_INDENT_SHARE) / deepest));
}

/** Which of the two lists a row belongs to. */
export type ResourceOutlineKind = 'consumed' | 'catalyst';

/**
 * The places in the tree the user has called a tool, by node id. Nothing is on the pack's word:
 * `consumed` below says what the recipe does with an item, which is worth knowing but is not the
 * same as how someone wants to shop for it. One place picked is one place marked -- two recipes
 * wanting the same hammer are two separate decisions.
 */
export type CatalystItems = ReadonlySet<string>;

export function outlineRowKind(
  row: ResourceOutlineRow,
  catalysts?: CatalystItems,
): ResourceOutlineKind {
  return catalysts?.has(row.nodeId) ? 'catalyst' : 'consumed';
}

export interface ResourceOutlineOptions {
  /** Amounts the tree calculation worked out, keyed by node id. */
  requiredByNode?: ReadonlyMap<string, number | null>;
  /** Byproduct credit per node, which is empty when byproducts are turned off. */
  byproductCoverageByNode?: ReadonlyMap<string, NodeByproductCoverage>;
  /** An active branch focus: only the nodes it allows are listed. */
  visibleNodeIds?: ReadonlySet<string>;
  /** The places the user has called a tool, which hold their position rather than being sorted. */
  catalysts?: CatalystItems;
}

/** Supplied entirely by something the tree already makes, so there is nothing left to gather. */
function isByproductCovered(coverage: NodeByproductCoverage | undefined): boolean {
  return coverage !== undefined && coverage.remainingAmount === 0 && coverage.creditedAmount > 0;
}

/** A node is a section once its recipe is set, whether that recipe is currently folded or not. */
export function isOutlineBranch(node: ItemTreeNode): boolean {
  return node.source !== undefined || node.collapsedSource !== undefined;
}

/** How many of a node the whole tree asks for, or null when the pack does not say. */
export function outlineAmount(
  node: ItemTreeNode,
  amounts?: ReadonlyMap<string, number | null>,
): number | null {
  // A calculated null is explicitly unknown, not permission to use an unscaled per-craft count.
  return amounts?.has(node.id) ? amounts.get(node.id)! : node.amount ?? null;
}

export function resourceOutlineRows(
  root: ItemTreeNode | null,
  options: ResourceOutlineOptions = {},
): ResourceOutlineRow[] {
  if (!root) return [];
  const rows: ResourceOutlineRow[] = [];
  const {requiredByNode, byproductCoverageByNode, visibleNodeIds, catalysts} = options;

  const visit = (node: ItemTreeNode, depth: number) => {
    // A folded branch keeps its subtree, so it is walked for structure but never listed: its
    // contents are put away in the tree and belong put away here too.
    const inputs = node.source?.inputs ?? [];
    // Biggest job first within each section, unknown amounts last, which is the order the list
    // is worked through -- the nesting decides the shape, this decides the order inside it.
    const sorted = inputs
      .filter(child => catalysts?.has(child.id) !== true)
      .sort((left, right) => {
        const l = outlineAmount(left, requiredByNode);
        const r = outlineAmount(right, requiredByNode);
        if (l == null || r == null) {
          if (l == null && r == null) return left.key.localeCompare(right.key);
          return l == null ? 1 : -1;
        }
        return l !== r ? r - l : left.key.localeCompare(right.key);
      });
    // A tool holds the place the recipe gave it. It is not a quantity to work through, so ordering
    // it by one buried it at the end of a section it belongs at the top of -- the one thing you
    // have to have before any of the rest is worth gathering.
    const children = sorted;
    inputs.forEach((child, index) => {
      if (catalysts?.has(child.id) === true) children.splice(index, 0, child);
    });
    for (const child of children) {
      if (visibleNodeIds && !visibleNodeIds.has(child.id)) continue;
      rows.push({
        nodeId: child.id,
        key: child.key,
        ...(child.tag === undefined ? {} : {tag: child.tag}),
        depth,
        amount: outlineAmount(child, requiredByNode),
        variants: child.variantCount ?? 1,
        expanded: child.source !== undefined,
        collapsed: child.source === undefined && child.collapsedSource !== undefined,
        byproductCredited: byproductCoverageByNode?.get(child.id)?.creditedAmount ?? 0,
        byproductCovered: isByproductCovered(byproductCoverageByNode?.get(child.id)),
        consumed: child.nonConsumed !== true,
        ...(child.retentionMode === undefined ? {} : {retentionMode: child.retentionMode}),
        ...(child.retentionUses === undefined ? {} : {retentionUses: child.retentionUses}),
      });
      if (child.source) visit(child, depth + 1);
    }
  };
  visit(root, 0);
  return rows;
}

/**
 * The rows a person still has to go and get: an expanded section is a step on the way rather than
 * something to gather, so the percentage counts what is left at the ends of the tree.
 */
export function outlineResourceRows(
  rows: readonly ResourceOutlineRow[],
): ResourceOutlineRow[] {
  return rows.filter(row => !row.expanded);
}

export interface GatherableOptions {
  byproductCoverageByNode?: ReadonlyMap<string, NodeByproductCoverage>;
  /** One list's worth, or the whole tree when it is left out. */
  kind?: ResourceOutlineKind;
  catalysts?: CatalystItems;
}

/**
 * Whether a node is itself something to go and get: the ends of the tree, and any tool. Covered by a
 * byproduct is not, so turning byproducts on moves the count as well as the amounts.
 */
function isGatherable(
  node: ItemTreeNode,
  {byproductCoverageByNode, kind, catalysts}: GatherableOptions,
): boolean {
  if (isByproductCovered(byproductCoverageByNode?.get(node.id))) return false;
  if (catalysts?.has(node.id) === true) return kind !== 'consumed';
  return kind !== 'catalyst' && !isOutlineBranch(node);
}

/**
 * A tool is the end of its own list: whether it is bought or built, what the tools list asks for is
 * the tool. Its ingredients belong to the materials list, which is why the walk carries on through
 * it there -- moving an item between lists moves that item, not the work under it.
 */
function countsWhatIsBelow(node: ItemTreeNode, {kind, catalysts}: GatherableOptions): boolean {
  return kind !== 'catalyst' || catalysts?.has(node.id) !== true;
}

/**
 * Every gatherable item beneath a node: the ends of its branch, which are the things a person
 * actually collects. It follows a folded subtree as well as an open one, so ticking a section that
 * is currently put away still ticks what it holds rather than silently nothing.
 *
 * Identified by node rather than by item, because two recipes wanting the same thing are two
 * separate jobs. A ring block and a chevron block that each need eighty hieroglyphs need a hundred
 * and sixty between them, and gathering the ring block's eighty does not gather the chevron's --
 * keyed by item, one tick would have struck off both and the list would have read half done. The
 * flat totals still add them together, which is the right answer to a different question.
 */
export function gatherableNodeIdsUnder(
  node: ItemTreeNode,
  options: GatherableOptions = {},
): string[] {
  const nodeIds: string[] = [];
  const visit = (current: ItemTreeNode) => {
    if (isGatherable(current, options)) nodeIds.push(current.id);
    if (!countsWhatIsBelow(current, options)) return;
    for (const child of (current.source ?? current.collapsedSource)?.inputs ?? []) visit(child);
  };
  visit(node);
  return nodeIds;
}

/** How much of what is gatherable beneath a node has been gathered. */
export interface BranchProgress {
  gathered: number;
  total: number;
}

/**
 * The progress of every branch at once, by node id. Asking for each row's own branch in turn walks
 * the tree once per row, which on a tree of thousands froze the page for a second at every edit.
 */
export function branchProgress(
  root: ItemTreeNode,
  gathered: ReadonlySet<string>,
  options: GatherableOptions = {},
): ReadonlyMap<string, BranchProgress> {
  const progress = new Map<string, BranchProgress>();
  const visit = (node: ItemTreeNode): BranchProgress => {
    const total = isGatherable(node, options) ? 1 : 0;
    const branch = {total, gathered: total === 1 && gathered.has(node.id) ? 1 : 0};
    const adds = countsWhatIsBelow(node, options);
    for (const child of (node.source ?? node.collapsedSource)?.inputs ?? []) {
      const below = visit(child);
      if (!adds) continue;
      branch.total += below.total;
      branch.gathered += below.gathered;
    }
    progress.set(node.id, branch);
    return branch;
  };
  visit(root);
  return progress;
}

/**
 * One list's worth of rows. A section is kept when it holds something the list wants, so a tool
 * buried three recipes down still arrives with the path that explains where it is needed.
 */
export function filterOutlineRows(
  rows: readonly ResourceOutlineRow[],
  kind: ResourceOutlineKind,
  catalysts?: CatalystItems,
): ResourceOutlineRow[] {
  // The materials list is the whole tree. A tool stays where it sits, marked and uncounted, because
  // its place in the build is worth seeing even when gathering it is a different job -- taking the
  // row away left a hole where something is plainly needed.
  if (kind === 'consumed') return [...rows];
  const keep = rows.map(row => outlineRowKind(row, catalysts) === kind);
  for (let index = rows.length - 1; index >= 0; index -= 1) {
    if (keep[index] || !rows[index].expanded) continue;
    for (let next = index + 1; next < rows.length && rows[next].depth > rows[index].depth; next += 1) {
      if (keep[next]) {
        keep[index] = true;
        break;
      }
    }
  }
  return rows
    .filter((_row, index) => keep[index])
    // On the tools list a tool is a single line, even when its own recipe is open in the tree: what
    // the list asks for is the tool, and what it takes to make one is materials.
    .map(row =>
      kind === 'catalyst' && outlineRowKind(row, catalysts) === 'catalyst' && row.expanded
        ? {...row, expanded: false, collapsed: false}
        : row,
    );
}
