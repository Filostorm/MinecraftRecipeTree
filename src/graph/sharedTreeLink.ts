/**
 * Links to one tree: `/t/CODE`, which the site opens as `/?tree=CODE`.
 *
 * The file has no React or React Native imports so it runs under `node --test`.
 */

const SHARED_TREE_LINK = /(?:\/t\/|[?&]tree=)([A-Za-z0-9]{10})(?![A-Za-z0-9])/u;

/** The code in a pasted tree link; null for anything else, such as a tree's JSON. */
export function sharedTreeCodeIn(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length > 300 || trimmed.startsWith('{')) return null;
  return SHARED_TREE_LINK.exec(trimmed)?.[1].toUpperCase() ?? null;
}

/** The tree this tab was opened for, taken out of the address so a reload does not reopen it. */
export function takeSharedTreeCode(): string | null {
  const url = new URL(window.location.href);
  const arrived = url.searchParams.get('tree');
  if (arrived === null) return null;
  url.searchParams.delete('tree');
  window.history.replaceState(window.history.state, '', url.toString());
  return sharedTreeCodeIn(`?tree=${arrived}`);
}
