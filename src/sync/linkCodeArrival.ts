const LINK_CODE_KEY = 'recipe-tree:link-code';
const LINK_CODE_PATTERN = /^[A-Za-z0-9-]{8,12}$/u;

/**
 * The code this tab was opened with from the mod's link screen (`/?link=…`), if any. Signing in
 * leaves the site and comes back to its front page, so the tab remembers the code until
 * `forgetLinkCode`.
 */
export function takeLinkCode(): string | null {
  const url = new URL(window.location.href);
  const arrived = url.searchParams.get('link');
  if (arrived !== null) {
    url.searchParams.delete('link');
    window.history.replaceState(window.history.state, '', url.toString());
    if (LINK_CODE_PATTERN.test(arrived)) window.sessionStorage.setItem(LINK_CODE_KEY, arrived.toUpperCase());
  }
  return window.sessionStorage.getItem(LINK_CODE_KEY);
}

export function forgetLinkCode(): void {
  // The apps have no tab to remember a code.
  if (typeof window !== 'undefined' && window.sessionStorage) window.sessionStorage.removeItem(LINK_CODE_KEY);
}
