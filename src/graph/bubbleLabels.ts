import {crispIconSide, smallestPictureTile, type MapContent, type MapText} from './treeMapLabels.ts';

/** From this radius on there is room for how many below the picture, and then for the name too. */
const ROOM_FOR_VALUE = 15;
const ROOM_FOR_NAME = 31;
const SHORTEST_NAME = 40;
const LINE_HEIGHT = 1.2;

const between = (least: number, value: number, most: number) =>
  Math.min(most, Math.max(least, value));

/** How wide a character can get, in the widest of the app's fonts, and how wide most are. */
const WIDEST = 0.65;
const USUAL = 0.57;

/** How wide a circle is at a line of text, which has to fit at its upper and its lower edge. */
function roomAt(radius: number, top: number, height: number): number {
  const furthest = Math.max(Math.abs(top), Math.abs(top + height));
  return furthest >= radius ? 0 : 2 * Math.sqrt(radius * radius - furthest * furthest);
}

/**
 * What a bubble of this radius shows, measured from its middle. `lengths` are how many characters
 * its number and its name have: long ones are written smaller, as far as they stay readable.
 */
export function bubbleContent(
  radius: number,
  lengths: {value: number; name: number},
  pixelRatio: number,
): MapContent {
  if (radius * 2 < smallestPictureTile(pixelRatio)) return {icon: null, value: null, name: null};
  // In steps, so that a growing bubble does not ask for a new size of its font on every frame.
  const halves = (size: number) => Math.round(size * 2) / 2;
  const valueSize = halves(
    between(9, Math.min(radius * 0.36, (radius * 1.5) / (lengths.value * WIDEST)), 22),
  );
  const nameSize = halves(
    between(9, Math.min(radius * 0.21, (radius * 1.3) / (lengths.name * USUAL)), 14),
  );

  for (const lines of [2, 1, 0]) {
    if (radius < [0, ROOM_FOR_VALUE, ROOM_FOR_NAME][lines]) continue;
    const side = crispIconSide(radius * [1.34, 0.92, 0.8][lines], pixelRatio);
    const valueHeight = lines > 0 ? valueSize * LINE_HEIGHT : 0;
    const nameHeight = lines > 1 ? nameSize * LINE_HEIGHT : 0;
    const top = -(side + valueHeight + nameHeight) / 2;
    const line = (at: number, height: number, size: number): MapText => {
      const w = roomAt(radius * 0.94, at, height);
      return {x: -w / 2, y: at, w, h: height, size, align: 'center'};
    };
    const value = lines > 0 ? line(top + side, valueHeight, valueSize) : null;
    const name = lines > 1 ? line(top + side + valueHeight, nameHeight, nameSize) : null;
    if (value && value.w < lengths.value * valueSize * WIDEST) continue;
    if (name && name.w < SHORTEST_NAME) continue;
    return {icon: {x: -side / 2, y: top, w: side, h: side}, value, name};
  }
  return {icon: null, value: null, name: null};
}
