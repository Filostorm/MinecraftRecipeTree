import type {ItemTreeNode} from './model.ts';

/**
 * The whole tree on one surface. Everything there is to get for it is a tile, and an item made from
 * other items is the box around their tiles. Drawn with lines, a tree of two thousand recipes is
 * hundreds of screens wide; as a map all of it fits on a phone.
 */
export interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** An end of the tree: an item with nothing listed under it. */
export interface MapTile extends MapRect {
  node: ItemTreeNode;
  /** The box it lies in, as an index into `boxes`, or -1 straight on the map. */
  box: number;
}

/** An item, drawn around everything it is made from. */
export interface MapBox extends MapRect {
  /** The item, then the ones below it that nearly all of its tiles belong to: its trunk. */
  trunk: ItemTreeNode[];
  /** The box around this one, or -1 straight on the map. */
  parent: number;
  /** Height of the strip along the top that names the item; 0 where it goes unnamed. */
  header: number;
  /** Everything inside, however deep: `tiles[firstTile]` up to but not including `tiles[endTile]`. */
  firstTile: number;
  endTile: number;
}

export interface TreeMap {
  width: number;
  height: number;
  /** The item the map shows, then its trunk, as for a box. */
  trunk: ItemTreeNode[];
  /** A box always comes before the boxes inside it. */
  boxes: MapBox[];
  tiles: MapTile[];
}

/** What an item is made from, also while its branch is folded away in the tree. */
export function partsOf(node: ItemTreeNode): readonly ItemTreeNode[] {
  return (node.source ?? node.collapsedSource)?.inputs ?? [];
}

/** What there is to get for an item: everything below it with nothing below that. */
export function endsOf(node: ItemTreeNode): ItemTreeNode[] {
  const ends: ItemTreeNode[] = [];
  const stack = [node];
  while (stack.length > 0) {
    const next = stack.pop()!;
    const parts = partsOf(next);
    if (parts.length === 0) ends.push(next);
    for (let index = parts.length - 1; index >= 0; index -= 1) stack.push(parts[index]);
  }
  return ends;
}

/** How much room each branch takes up, by node id, given how much each of its ends does. */
function measureBranches(
  root: ItemTreeNode,
  sizeOf: (node: ItemTreeNode) => number,
): Map<string, number> {
  const sizes = new Map<string, number>();
  const measure = (node: ItemTreeNode): number => {
    const parts = partsOf(node);
    const size =
      parts.length === 0
        ? sizeOf(node)
        : parts.reduce((total, part) => total + measure(part), 0);
    sizes.set(node.id, size);
    return size;
  };
  measure(root);
  return sizes;
}

/**
 * Splits a rectangle into one part per weight, each as close to a square as it gets: the
 * "squarified" treemap of Bruls, Huizing and van Wijk. The weights come largest first.
 */
export function squarify(weights: readonly number[], area: MapRect): MapRect[] {
  let {x, y, w, h} = area;
  if (w <= 0 || h <= 0) return weights.map(() => ({x, y, w: 0, h: 0}));

  const parts: MapRect[] = [];
  let weightLeft = weights.reduce((total, weight) => total + weight, 0);
  while (parts.length < weights.length) {
    // One row along the shorter side, taking parts for as long as that makes the worst one squarer.
    const side = Math.min(w, h);
    const areaPerWeight = (w * h) / weightLeft;
    const first = parts.length;
    let end = first;
    let rowWeight = 0;
    let worst = Infinity;
    while (end < weights.length) {
      const thickness = ((rowWeight + weights[end]) * areaPerWeight) / side;
      const longest = (weights[first] * areaPerWeight) / thickness;
      const shortest = (weights[end] * areaPerWeight) / thickness;
      const stretch = Math.max(longest / thickness, thickness / shortest);
      if (stretch > worst) break;
      worst = stretch;
      rowWeight += weights[end];
      end += 1;
    }

    const thickness = (rowWeight * areaPerWeight) / side;
    let along = 0;
    for (let index = first; index < end; index += 1) {
      const length = (weights[index] * areaPerWeight) / thickness;
      parts.push(
        w >= h
          ? {x, y: y + along, w: thickness, h: length}
          : {x: x + along, y, w: length, h: thickness},
      );
      along += length;
    }
    if (w >= h) {
      x += thickness;
      w -= thickness;
    } else {
      y += thickness;
      h -= thickness;
    }
    weightLeft -= rowWeight;
  }
  return parts;
}

export interface TreeMapOptions {
  width: number;
  height: number;
  /** How much room a tile gets compared to the others; they are all the same without it. */
  sizeOf?: (node: ItemTreeNode) => number;
}

interface MapPart {
  node: ItemTreeNode;
  size: number;
}

/** What goes into one box, or onto the map itself. */
interface MapContents {
  trunk: ItemTreeNode[];
  /** Where the tree splits. */
  branches: MapPart[];
  /** What joins the trunk on the way there, and what the branches would leave no room for. */
  shelf: MapPart[];
}

/** A branch is the trunk when everything beside it is less than this share. */
const TRUNK_ASIDE = 0.1;
/** A strip of the map thinner than this is a line rather than a place. */
const THINNEST_STRIP = 13;
/** Parts go on the shelf when the next larger one is at least this many times all of them. */
const DWARFED_BY = 4;
/** How tall a shelf is on the map and in a named box: enough for an icon with its name. */
const SHELF_HEIGHT = 20;
/** A box is named once it holds at most this share of the last named box around it. */
const NAMED_SHARE = 0.7;

function headerHeight(rect: MapRect): number {
  if (rect.w < 52 || rect.h < 48) return 0;
  return rect.h < 96 ? 15 : 19;
}

function totalSize(parts: readonly MapPart[]): number {
  return parts.reduce((total, part) => total + part.size, 0);
}

const largestFirst = (left: MapPart, right: MapPart) => right.size - left.size;

export function layoutTreeMap(focus: ItemTreeNode, options: TreeMapOptions): TreeMap {
  const {width, height, sizeOf = () => 1} = options;
  const sizes = measureBranches(focus, sizeOf);
  const boxes: MapBox[] = [];
  const tiles: MapTile[] = [];

  /**
   * Trees tend to start as one long trunk: an item made from one huge branch and a few simple
   * things, that branch from another one, and so on. In proportion those simple things would be
   * lines too thin to see, and every step of the trunk one more frame around the same tiles. So a
   * trunk shares a single box, with everything that joins it on the way on the shelf.
   */
  const contentsOf = (node: ItemTreeNode, area: MapRect): MapContents => {
    const longSide = Math.max(area.w, area.h);
    const trunk = [node];
    const shelf: MapPart[] = [];
    for (;;) {
      const last = trunk[trunk.length - 1];
      const branches = partsOf(last)
        .map(part => ({node: part, size: sizes.get(part.id)!}))
        .sort(largestFirst);
      const total = totalSize(branches);
      const thinnestShare = Math.min(1, THINNEST_STRIP / longSide);
      const isTrunk =
        partsOf(branches[0].node).length > 0 &&
        total - branches[0].size <= total * Math.max(TRUNK_ASIDE, thinnestShare / 2);
      if (isTrunk) {
        shelf.push(...branches.slice(1));
        trunk.push(branches[0].node);
        continue;
      }
      let kept = branches.length;
      let small = 0;
      for (let index = branches.length - 1; index > 0; index -= 1) {
        small += branches[index].size;
        if (small >= total * thinnestShare) break;
        if (branches[index - 1].size >= small * DWARFED_BY) kept = index;
      }
      shelf.push(...branches.splice(kept));
      return {trunk, branches, shelf: shelf.sort(largestFirst)};
    }
  };

  const placeParts = (parts: MapPart[], area: MapRect, box: number, namedSize: number) => {
    const rects = squarify(
      parts.map(part => part.size),
      area,
    );
    parts.forEach((part, index) => place(part.node, rects[index], box, namedSize));
  };

  /** Lays out the inside of a box and returns its trunk. */
  const fill = (node: ItemTreeNode, area: MapRect, box: number, namedSize: number) => {
    const {trunk, branches, shelf} = contentsOf(node, area);
    if (shelf.length === 0) {
      placeParts(branches, area, box, namedSize);
      return trunk;
    }
    // The shelf lies along the top, below the name. A small unnamed box puts it on its short side.
    const named = box === -1 || boxes[box].header > 0;
    const across = named || area.h >= area.w;
    const side = across ? area.h : area.w;
    const share = totalSize(shelf) / sizes.get(node.id)!;
    const thinnest = named ? SHELF_HEIGHT : Math.min(THINNEST_STRIP, side / 4);
    const depth = Math.min(side / 2, Math.max(side * share, thinnest));
    placeParts(shelf, across ? {...area, h: depth} : {...area, w: depth}, box, namedSize);
    placeParts(
      branches,
      across
        ? {...area, y: area.y + depth, h: area.h - depth}
        : {...area, x: area.x + depth, w: area.w - depth},
      box,
      namedSize,
    );
    return trunk;
  };

  const place = (node: ItemTreeNode, rect: MapRect, parent: number, namedSize: number) => {
    if (partsOf(node).length === 0) {
      tiles.push({...rect, node, box: parent});
      return;
    }
    const size = sizes.get(node.id)!;
    const header = size <= namedSize * NAMED_SHARE ? headerHeight(rect) : 0;
    const box: MapBox = {
      ...rect,
      trunk: [node],
      parent,
      header,
      firstTile: tiles.length,
      endTile: 0,
    };
    const index = boxes.push(box) - 1;
    const edge = header > 0 ? 3 : Math.min(rect.w, rect.h) > 40 ? 1 : 0;
    const top = Math.max(edge, header);
    const inside = {
      x: rect.x + edge,
      y: rect.y + top,
      w: Math.max(0, rect.w - edge * 2),
      h: Math.max(0, rect.h - top - edge),
    };
    box.trunk = fill(node, inside, index, header > 0 ? size : namedSize);
    box.endTile = tiles.length;
  };

  const area = {x: 0, y: 0, w: width, h: height};
  if (partsOf(focus).length === 0) {
    tiles.push({...area, node: focus, box: -1});
    return {width, height, trunk: [focus], boxes, tiles};
  }
  const trunk = fill(focus, area, -1, Infinity);
  return {width, height, trunk, boxes, tiles};
}

function contains(rect: MapRect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}

/** What lies at a point of the map: a tile, or the box whose name or edge is there. */
export interface MapSpot {
  tile: number;
  box: number;
}

/**
 * What someone means by a point on the map. A tile smaller than `reach` is too small to pick on
 * purpose, so there the point stands for the smallest box around it that is not.
 */
export function spotAt(map: TreeMap, x: number, y: number, reach = 0): MapSpot | null {
  const tile = map.tiles.findIndex(candidate => contains(candidate, x, y));
  if (tile >= 0 && Math.min(map.tiles[tile].w, map.tiles[tile].h) >= reach) {
    return {tile, box: map.tiles[tile].box};
  }
  // Boxes come after the ones around them, so the last match is the innermost.
  let box = tile >= 0 ? map.tiles[tile].box : -1;
  if (tile < 0) {
    for (let index = map.boxes.length - 1; index >= 0 && box < 0; index -= 1) {
      if (contains(map.boxes[index], x, y)) box = index;
    }
  }
  while (box >= 0 && Math.min(map.boxes[box].w, map.boxes[box].h) < reach) {
    box = map.boxes[box].parent;
  }
  if (box >= 0) return {tile: -1, box};
  return tile >= 0 ? {tile, box: map.tiles[tile].box} : null;
}

/** Where each item of the tree is on the map, by node id. A trunk shares the box it runs through. */
export function mapPlaces(map: TreeMap): ReadonlyMap<string, MapRect> {
  const places = new Map<string, MapRect>();
  for (const box of map.boxes) {
    for (const node of box.trunk) places.set(node.id, box);
  }
  for (const tile of map.tiles) places.set(tile.node.id, tile);
  return places;
}

/** The item a spot stands for. */
export function spotNode(map: TreeMap, spot: MapSpot): ItemTreeNode {
  return spot.tile >= 0 ? map.tiles[spot.tile].node : map.boxes[spot.box].trunk[0];
}

/**
 * Where to go from a spot to see it closer: the outermost box there, which is the next step in, or
 * nothing when the spot lies straight on the map.
 */
export function boxToEnter(map: TreeMap, spot: MapSpot): number {
  let box = spot.box;
  while (box >= 0 && map.boxes[box].parent >= 0) box = map.boxes[box].parent;
  return box;
}

/**
 * The item to fill the map with to see a place up close: itself when there is something inside it,
 * otherwise the recipe that asks for it. Null when the map is showing just that already.
 */
export function closerLook(map: TreeMap, nodeId: string): ItemTreeNode | null {
  const box =
    map.boxes.find(({trunk}) => trunk.some(node => node.id === nodeId)) ??
    map.boxes[map.tiles.find(({node}) => node.id === nodeId)?.box ?? -1];
  return box?.trunk[0] ?? null;
}
