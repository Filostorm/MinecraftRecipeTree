const COLORS = ['#7d5ba6', '#5b8aa6', '#5ba67d', '#a6915b', '#a65b5b', '#5b5fa6', '#86a65b'];

/** The colour that stands in for an item whose picture is missing, the same wherever it shows. */
export function itemIconFallbackColor(itemKey: string): string {
  let hash = 0;
  for (let index = 0; index < itemKey.length; index += 1) {
    hash = (hash * 31 + itemKey.charCodeAt(index)) | 0;
  }
  return COLORS[Math.abs(hash) % COLORS.length];
}
