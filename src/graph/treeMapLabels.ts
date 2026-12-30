import type {MapRect} from './treeMap.ts';

/** One line of text, centred in the height of its rectangle. */
export interface MapText extends MapRect {
  size: number;
  align: 'left' | 'center' | 'right';
}

/** What a tile or the name of a box shows, and where. Whatever does not fit is left out. */
export interface MapContent {
  icon: MapRect | null;
  value: MapText | null;
  name: MapText | null;
}

const LARGEST_ICON = 128;
const PADDING = 4;
const LINE_HEIGHT = 1.25;
/** A name cut shorter than this says nothing. By itself it may be tighter: short ones still fit. */
const SHORTEST_NAME = 38;
const SHORTEST_NAME_ALONE = 24;
/** From this height on, a wide tile has room for a picture with text below it. */
const STACKED_FROM = 60;

/** How wide a number can get, in the widest of the app's fonts. */
const numberWidth = (length: number, size: number) => length * size * 0.65;

/** The least a tile measures for its picture to be recognised. A sharp screen manages with less. */
export function smallestPictureTile(pixelRatio: number): number {
  return pixelRatio >= 2 ? 7 : 9;
}

/**
 * The size to draw an item's picture at. Most are pixel art, 16 pixels to a side, which only looks
 * crisp in whole steps; below that size it is no more than a hint of colour.
 */
export function crispIconSide(room: number, pixelRatio: number): number {
  const pixels = Math.min(room, LARGEST_ICON) * pixelRatio;
  if (pixels < 16) return room;
  const step = pixels < 32 ? 8 : 16;
  return (Math.floor(pixels / step) * step) / pixelRatio;
}

/** A picture with its name behind it, and at the far end how many. */
function rowContent(
  row: MapRect,
  valueLength: number,
  pixelRatio: number,
  keep: 'name' | 'value',
): MapContent {
  const size = Math.min(12, Math.max(10, row.h * 0.62));
  const side = crispIconSide(Math.min(row.h - 3, 32), pixelRatio);
  const left = row.x + PADDING + side + PADDING;
  const room = row.x + row.w - PADDING - left;
  const valueWidth = numberWidth(valueLength, size);
  const nameWidth = room - valueWidth - PADDING;
  const hasBoth = nameWidth >= SHORTEST_NAME;
  const hasValue = hasBoth || (keep === 'value' && room >= valueWidth);
  const hasName = hasBoth || (keep === 'name' && room >= SHORTEST_NAME_ALONE);
  const line = {y: row.y, h: row.h, size};
  return {
    icon: {x: row.x + PADDING, y: row.y + (row.h - side) / 2, w: side, h: side},
    name: hasName ? {...line, x: left, w: hasBoth ? nameWidth : room, align: 'left'} : null,
    value: hasValue
      ? {...line, x: left + room - valueWidth, w: valueWidth, align: 'right'}
      : null,
  };
}

/** What a tile shows. `valueLength` is how many characters its number has. */
export function tileContent(tile: MapRect, valueLength: number, pixelRatio: number): MapContent {
  const {x, y, w, h} = tile;
  const side = Math.min(w, h);
  if (side < smallestPictureTile(pixelRatio)) return {icon: null, value: null, name: null};
  if (w >= h * 2.2 && w >= 56 && h >= 14 && h < STACKED_FROM) {
    return rowContent(tile, valueLength, pixelRatio, 'value');
  }

  // A stack: the picture, below it how many, below that the name.
  const size = Math.min(20, Math.max(10, 8.5 + side / 30));
  const line = size * LINE_HEIGHT;
  const room = h - PADDING * 2;
  let lines = 0;
  if (w - PADDING >= numberWidth(valueLength, size)) {
    if (room >= 13 + line) lines = 1;
    if (room >= 16 + line * 2 && w >= SHORTEST_NAME + PADDING * 2) lines = 2;
  }
  const iconRoom = lines === 0 ? side * 0.84 : Math.min(w - PADDING * 2, room - lines * line);
  const icon = crispIconSide(iconRoom, pixelRatio);
  const top = y + (h - icon - lines * line) / 2;
  const text = (index: number): MapText | null =>
    index < lines
      ? {
          x: x + PADDING / 2,
          y: top + icon + index * line,
          w: w - PADDING,
          h: line,
          size,
          align: 'center',
        }
      : null;
  return {
    icon: {x: x + (w - icon) / 2, y: top, w: icon, h: icon},
    value: text(0),
    name: text(1),
  };
}

/** What stands in the strip along the top of a named box. */
export function headerContent(
  {x, y, w, header}: MapRect & {header: number},
  valueLength: number,
  pixelRatio: number,
): MapContent {
  return rowContent({x, y, w, h: header}, valueLength, pixelRatio, 'name');
}
