import type {MapRect} from './treeMap.ts';

/** One line of text, centred in the height of its rectangle. */
export interface MapText extends MapRect {
  size: number;
  align: 'left' | 'center' | 'right';
}

/** What a bubble shows, and where. Whatever does not fit is left out. */
export interface MapContent {
  icon: MapRect | null;
  value: MapText | null;
  name: MapText | null;
}

const LARGEST_ICON = 128;

/** The least a bubble measures for its picture to be recognised. A sharp screen manages with less. */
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
