import type {MapRect, MapTile, TreeMap} from './treeMap.ts';

export const DIVE_MS = 340;

/** How one map turns into another that shows a part of it more closely, or the other way round. */
export interface MapDive {
  outer: TreeMap;
  inner: TreeMap;
  /** The part of the outer map that the inner one shows. */
  entered: MapRect;
  /** For each tile of the inner map, the same one on the outer. */
  origins: MapTile[];
  /** The tiles of the outer map that the inner one leaves out. */
  others: MapTile[];
  inward: boolean;
}

/** Matches up two maps of the same tree, or returns null when they show unrelated parts of it. */
export function planDive(from: TreeMap, to: TreeMap): MapDive | null {
  const inward = to.tiles.length <= from.tiles.length;
  const [outer, inner] = inward ? [from, to] : [to, from];
  const outerTiles = new Map(outer.tiles.map(tile => [tile.node.id, tile]));
  const origins: MapTile[] = [];
  for (const tile of inner.tiles) {
    const origin = outerTiles.get(tile.node.id);
    if (!origin) return null;
    origins.push(origin);
    outerTiles.delete(tile.node.id);
  }
  if (origins.length === 0) return null;
  return {
    outer,
    inner,
    entered: rectAround(origins),
    origins,
    others: [...outerTiles.values()],
    inward,
  };
}

function rectAround(rects: readonly MapRect[]): MapRect {
  let left = Infinity;
  let top = Infinity;
  let right = 0;
  let bottom = 0;
  for (const {x, y, w, h} of rects) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + w);
    bottom = Math.max(bottom, y + h);
  }
  return {x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top)};
}

const between = (from: number, to: number, share: number) => from + (to - from) * share;

export function rectBetween(from: MapRect, to: MapRect, share: number): MapRect {
  return {
    x: between(from.x, to.x, share),
    y: between(from.y, to.y, share),
    w: between(from.w, to.w, share),
    h: between(from.h, to.h, share),
  };
}

/** Where `rect` ends up when what is in `from` is stretched over `to`. */
export function projected(rect: MapRect, from: MapRect, to: MapRect): MapRect {
  const scaleX = to.w / from.w;
  const scaleY = to.h / from.h;
  return {
    x: to.x + (rect.x - from.x) * scaleX,
    y: to.y + (rect.y - from.y) * scaleY,
    w: rect.w * scaleX,
    h: rect.h * scaleY,
  };
}
