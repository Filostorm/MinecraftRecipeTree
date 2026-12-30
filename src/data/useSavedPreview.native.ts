import {useEffect, useReducer} from 'react';
import {isStorable, knownPreview, savePreview} from './previewStore.native';

/** A recipe picture as stored on the phone, or undefined until it is. */
export function useSavedPreview(uri: string | undefined): string | undefined {
  const [, showSaved] = useReducer((count: number) => count + 1, 0);
  const available = uri && (isStorable(uri) ? knownPreview(uri) : uri);
  useEffect(() => {
    if (!uri || available) return undefined;
    let isCurrent = true;
    void savePreview(uri).then(() => {
      if (isCurrent) showSaved();
    });
    return () => {
      isCurrent = false;
    };
  }, [available, uri]);
  return available || undefined;
}
