/**
 * One modpack is written several ways: "MeatballCraft" on the website, "Meatballcraft" in the pack's
 * own manifest. Letters and digits identify it; case, spaces and punctuation do not. The mods apply
 * the same rule (`RecipeTreeSyncDocuments.packKey`), so change both together.
 */
export function packNameKey(name: string): string {
  const key = name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
  return key || name.trim();
}

export function samePackName(left: string, right: string): boolean {
  return left === right || packNameKey(left) === packNameKey(right);
}
