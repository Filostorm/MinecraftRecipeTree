import {copyText} from '../ui/clipboard';

/** Copies the link; the window shows it as well, for browsers that refuse the clipboard. */
export async function shareLink(url: string): Promise<string> {
  try {
    await copyText(url);
    return 'Link copied.';
  } catch (error) {
    console.warn('The tree link could not be copied.', error);
    return 'Your link is ready. Select it above to copy it.';
  }
}
