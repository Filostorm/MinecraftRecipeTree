import {Share} from 'react-native';

export async function shareLink(url: string): Promise<string> {
  const result = await Share.share({message: url});
  return result.action === Share.dismissedAction ? 'Your link is ready.' : 'Link shared.';
}
