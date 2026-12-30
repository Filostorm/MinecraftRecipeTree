import type {MapBox, MapRect} from './treeMap.ts';
import {smallestPictureTile} from './treeMapLabels.ts';

/** A rectangle with rounded corners. */
export interface MapShape extends MapRect {
  radius: number;
}

/** A tile as it is drawn. The gap around it thins out as tiles get too small to spare it. */
export function tileShape({x, y, w, h}: MapRect, pixelRatio: number): MapShape {
  const side = Math.min(w, h);
  const gap = side >= 24 ? 1 : side >= 6 ? 0.5 : side * 0.08;
  return {
    x: x + gap,
    y: y + gap,
    w: Math.max(0, w - gap * 2),
    h: Math.max(0, h - gap * 2),
    radius: side < smallestPictureTile(pixelRatio) ? 0 : Math.min(5, side * 0.14),
  };
}

/** The frame of a box shown at `rect`, or null for one without: too small, and without a name. */
export function boxShape(box: MapBox, rect: MapRect = box): MapShape | null {
  const isNamed = box.header > 0;
  if (!isNamed && Math.min(box.w, box.h) <= 40) return null;
  return {
    x: rect.x + 0.5,
    y: rect.y + 0.5,
    w: Math.max(0, rect.w - 1),
    h: Math.max(0, rect.h - 1),
    radius: isNamed ? 6 : 4,
  };
}

/** The ring around a place. Around a speck the ring is what has to be seen; others stay within. */
export function ringShape({x, y, w, h}: MapRect, lineWidth: number): MapShape {
  const grown = Math.max(-lineWidth / 2, (7 - Math.min(w, h)) / 2);
  return {x: x - grown, y: y - grown, w: w + grown * 2, h: h + grown * 2, radius: 5};
}

const short = (value: number) => String(Math.round(value * 100) / 100);

/** A shape as a piece of SVG path. */
export function outline({x, y, w, h, radius}: MapShape): string {
  const r = Math.min(radius, w / 2, h / 2);
  if (r <= 0) return `M${short(x)} ${short(y)}h${short(w)}v${short(h)}h${short(-w)}z`;
  const [corner, back] = [short(r), short(-r)];
  const [across, down] = [w - r * 2, h - r * 2];
  return (
    `M${short(x + r)} ${short(y)}h${short(across)}q${corner} 0 ${corner} ${corner}` +
    `v${short(down)}q0 ${corner} ${back} ${corner}` +
    `h${short(-across)}q${back} 0 ${back} ${back}` +
    `v${short(-down)}q0 ${back} ${corner} ${back}z`
  );
}
