import {useMemo} from 'react';
import {useData} from '../data/DataContext';
import {canvasIconsFor, type CanvasIcons} from './canvasIcons';

/** The open pack's item pictures, for a canvas. */
export function useCanvasIcons(): CanvasIcons {
  const data = useData();
  return useMemo(
    () =>
      canvasIconsFor(data.datasetIdentity, ({uri, itemKey, label}) =>
        data.reportItemIconFailure({
          uri,
          itemKey,
          label,
          detail: 'The picture could not be loaded for a canvas.',
        }),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a pack's own object never changes.
    [data.datasetIdentity],
  );
}
