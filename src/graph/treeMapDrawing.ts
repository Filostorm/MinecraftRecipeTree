import type {ItemTreeNode} from './model.ts';
import type {MapRect, TreeMap} from './treeMap.ts';
import {headerContent, tileContent, type MapContent, type MapText} from './treeMapLabels.ts';
import type {ItemLook} from './treeMapLook.ts';
import {boxShape, outline, ringShape, tileShape} from './treeMapShapes.ts';

export interface DrawnPicture extends MapRect {
  id: string;
  look: ItemLook;
}

export interface DrawnText extends MapText {
  id: string;
  text: string;
  color: string;
  isBold: boolean;
}

/**
 * The map for a screen without a canvas. All tiles of one colour are a single path, as thousands
 * of views would take a phone seconds to put up; only pictures and text are views of their own.
 */
export interface MapDrawing {
  /** In the order to draw them in, since boxes lie in each other. */
  boxes: {path: string; isNamed: boolean}[];
  tiles: {path: string; fill: string}[];
  /** The largest first, which are what is looked at first. */
  pictures: DrawnPicture[];
  texts: DrawnText[];
}

export interface MapInks {
  name: string;
  value: string;
}

export function drawTreeMap(
  map: TreeMap,
  lookOf: (node: ItemTreeNode) => ItemLook,
  pixelRatio: number,
  headerInks: MapInks,
): MapDrawing {
  const boxes: MapDrawing['boxes'] = [];
  const pictures: DrawnPicture[] = [];
  const texts: DrawnText[] = [];
  const outlines = new Map<string, string[]>();

  const add = ({id}: ItemTreeNode, content: MapContent, look: ItemLook, inks: MapInks) => {
    const {icon, name, value} = content;
    if (icon) pictures.push({...icon, id, look});
    if (name && canRead(name, look.name)) {
      texts.push({...name, id: `${id} name`, text: look.name, color: inks.name, isBold: false});
    }
    if (value) {
      texts.push({...value, id: `${id} value`, text: look.value, color: inks.value, isBold: true});
    }
  };

  for (const tile of map.tiles) {
    const look = lookOf(tile.node);
    const sameFill = outlines.get(look.fill);
    const path = outline(tileShape(tile, pixelRatio));
    if (sameFill) sameFill.push(path);
    else outlines.set(look.fill, [path]);
    const inks = {name: look.ink, value: look.ink};
    add(tile.node, tileContent(tile, look.value.length, pixelRatio), look, inks);
  }
  for (const box of map.boxes) {
    const shape = boxShape(box);
    if (!shape) continue;
    const isNamed = box.header > 0;
    const last = boxes[boxes.length - 1];
    if (last?.isNamed === isNamed) last.path += outline(shape);
    else boxes.push({path: outline(shape), isNamed});
    if (!isNamed) continue;
    const look = lookOf(box.trunk[0]);
    const name = box.trunk.map(node => lookOf(node).name).join(' › ');
    add(
      box.trunk[0],
      headerContent(box, look.value.length, pixelRatio),
      {...look, name},
      headerInks,
    );
  }

  return {
    boxes,
    tiles: [...outlines].map(([fill, paths]) => ({fill, path: paths.join('')})),
    pictures: pictures.sort((left, right) => right.w - left.w),
    texts,
  };
}

/** Whether enough of a name fits to tell which one it is. The rest makes way for an ellipsis. */
function canRead({w, size}: MapText, name: string): boolean {
  return w >= size * Math.min(2.6, name.length * 0.6);
}

/** Shades all of the map but some places on it. */
export function shadeAround({width, height}: TreeMap, places: readonly MapRect[]): string {
  // Holes in a hole would be shaded again, so of places within each other only the outer counts.
  const holes = places.filter(
    place => !places.some(other => other !== place && isWithin(place, other)),
  );
  return [
    `M0 0h${width}v${height}h${-width}z`,
    ...holes.map(place => outline({...place, radius: 5})),
  ].join('');
}

function isWithin(inner: MapRect, outer: MapRect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.w <= outer.x + outer.w &&
    inner.y + inner.h <= outer.y + outer.h
  );
}

/** Rings around places. One around a speck is large enough to be seen, the others lie within. */
export function ringsAround(places: readonly MapRect[], lineWidth: number): string {
  return places.map(place => outline(ringShape(place, lineWidth))).join('');
}
