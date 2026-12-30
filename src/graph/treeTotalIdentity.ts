/** How much of one item, or of any item of a tag, comes together from the whole tree. */
export interface TreeTotal {
  key: string;
  amount: number | null;
  variants: number;
  tag?: string;
}

export interface TreeTotalIdentitySource {
  key: string;
  tag?: string;
  variants?: number;
  variantCount?: number;
  alternatives?: string[];
}

/** What makes two ingredients the same: the item, or the tag where any of its items will do. */
export function treeTotalIdentity(total: TreeTotalIdentitySource): string {
  const variants = total.variants ?? total.variantCount ?? total.alternatives?.length ?? 1;
  return total.tag && variants > 1 ? `#${total.tag}` : total.key;
}

/** One unknown amount makes the whole total unknown. */
export function addTotal(
  target: Map<string, TreeTotal>,
  key: string,
  amount: number | null,
  variants = 1,
  tag?: string,
): void {
  const logicalKey = treeTotalIdentity({key, tag, variants});
  const current = target.get(logicalKey) ?? {key, amount: 0, variants: 1, tag};
  current.amount = current.amount === null || amount === null ? null : current.amount + amount;
  current.variants = Math.max(current.variants, variants);
  target.set(logicalKey, current);
}
