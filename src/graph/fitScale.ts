export const MAX_AUTOMATIC_GRAPH_SCALE = 1;
export const MIN_GRAPH_SCALE = 0.12;
export const GRAPH_FIT_PADDING = 60;

/**
 * How a tree too large to be shown as a whole starts out: close enough to read its first recipes,
 * and to see them as they are rather than as the plain chips of the overview.
 */
export const GRAPH_START_SCALE = 0.45;

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/**
 * Fit the graph without automatically enlarging its pixel art. Fractional scaling is
 * reserved for graphs that are too large for the available viewport. One that could not be made out
 * at all is not shrunk any further, but shown from where it starts.
 */
export function automaticGraphFitScale(
  viewportWidth: number,
  viewportHeight: number,
  boundsWidth: number,
  boundsHeight: number,
): number {
  if (
    ![viewportWidth, viewportHeight, boundsWidth, boundsHeight].every(Number.isFinite) ||
    viewportWidth <= 0 ||
    viewportHeight <= 0 ||
    boundsWidth <= 0 ||
    boundsHeight <= 0
  ) {
    throw new Error('Graph fit dimensions must be positive finite values.');
  }
  const availableWidth = Math.max(1, viewportWidth - GRAPH_FIT_PADDING);
  const availableHeight = Math.max(1, viewportHeight - GRAPH_FIT_PADDING);
  const scale = Math.min(
    MAX_AUTOMATIC_GRAPH_SCALE,
    availableWidth / boundsWidth,
    availableHeight / boundsHeight,
  );
  return scale < MIN_GRAPH_SCALE ? GRAPH_START_SCALE : scale;
}

/** Where to begin along one side of the screen: `focus` in the middle, without showing emptiness. */
function startAlong(length: number, min: number, max: number, focus: number, scale: number): number {
  const margin = GRAPH_FIT_PADDING / 2;
  if ((max - min) * scale <= length - GRAPH_FIT_PADDING) {
    return length / 2 - ((min + max) / 2) * scale;
  }
  const atStart = margin - min * scale;
  const atEnd = length - margin - max * scale;
  return Math.min(atStart, Math.max(atEnd, length / 2 - focus * scale));
}

/** Shows the whole tree, or where it starts when it is too large for that. */
export function graphFitTransform(
  viewport: {w: number; h: number},
  {minX, minY, maxX, maxY}: Bounds,
  start: {x: number; y: number},
): {x: number; y: number; scale: number} {
  const scale = automaticGraphFitScale(
    viewport.w,
    viewport.h,
    Math.max(GRAPH_FIT_PADDING, maxX - minX),
    Math.max(GRAPH_FIT_PADDING, maxY - minY),
  );
  return {
    x: startAlong(viewport.w, minX, maxX, start.x, scale),
    y: startAlong(viewport.h, minY, maxY, start.y, scale),
    scale,
  };
}
