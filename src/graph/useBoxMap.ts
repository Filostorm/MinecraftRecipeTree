import {useMemo, useState} from 'react';
import type {ItemTreeNode} from './model';
import {closerLook, endsOf, layoutTreeMap, mapPlaces} from './treeMap';
import {heatAmount, tileSizeFor} from './treeMapHeat';
import {pathToNode} from './treeMapIndex';
import type {MapItems} from './treeMapItems';

/** The box map: which branch it shows, how that is laid out, and the ways in and out of it. */
export function useBoxMap(
  {index, amountAt}: MapItems,
  root: ItemTreeNode,
  startAt: string | null,
  size: {width: number; height: number},
) {
  const [trailIds, setTrailIds] = useState(() =>
    startAt === null ? [root.id] : [root.id, startAt],
  );
  // An edit may have taken away what the map was showing. It then shows what was around that.
  const trail = trailIds.flatMap(id => index.nodes.get(id) ?? []);
  const focus = trail[trail.length - 1];
  const setTrail = (steps: readonly ItemTreeNode[]) => setTrailIds(steps.map(step => step.id));

  const map = useMemo(() => {
    // Sizes are to scale among the things on screen. Taken over the whole of a huge tree, even two
    // of one thing and one of another would come out all but the same.
    const amountOf = (node: ItemTreeNode) => heatAmount(node.key, amountAt(node));
    const sizeFor = tileSizeFor(endsOf(focus).flatMap(end => amountOf(end) ?? []));
    return layoutTreeMap(focus, {...size, sizeOf: node => sizeFor(amountOf(node))});
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new index means the tree was edited.
  }, [amountAt, focus, index, size]);
  const places = useMemo(() => mapPlaces(map), [map]);

  return {
    map,
    places,
    trail,
    focus,
    goTo: (step: ItemTreeNode) => setTrail(trail.slice(0, trail.indexOf(step) + 1)),
    enter: (node: ItemTreeNode) => setTrail([...trail, node]),
    leave: () => {
      if (trail.length > 1) setTrail(trail.slice(0, -1));
    },
    /** Goes no further out than it takes to have a place on the map. */
    makeRoomFor: (node: ItemTreeNode) => {
      const path = new Set(pathToNode(index, node));
      const astray = trail.findIndex(step => !path.has(step));
      if (astray > 0) setTrail(trail.slice(0, astray));
    },
    /** What to go into to see more of a place, or null where the map shows all there is. */
    closerTo: (node: ItemTreeNode) => closerLook(map, node.id),
  };
}
