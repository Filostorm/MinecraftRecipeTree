import type {CanvasIcons} from './canvasIcons';
import {CanvasPainter} from './canvasPainter';
import type {ItemTreeNode} from './model';
import type {MapBox, MapRect, MapTile, TreeMap} from './treeMap';
import {DIVE_MS, planDive, projected, rectBetween, type MapDive} from './treeMapDive';
import {headerContent, smallestPictureTile, tileContent} from './treeMapLabels';
import type {ItemLook} from './treeMapLook';
import {boxShape, ringShape, tileShape, type MapShape} from './treeMapShapes';

export interface MapPicture {
  map: TreeMap;
  lookOf: (node: ItemTreeNode) => ItemLook;
  /** How much larger than its layout the map is shown. */
  scale: number;
}

/** What to bring out: every place of the chosen item, and lightly those under the pointer. */
export interface MapHighlight {
  chosen: readonly MapRect[];
  /** Puts everything but the chosen places in the shade, to find them in a crowd. */
  shadeOthers: boolean;
  /** The one of them that was picked. */
  picked: MapRect | null;
  pointed: MapRect | null;
  related: readonly MapRect[];
}

/** A dive under way, from one picture into the other. */
interface Dive extends MapDive {
  outerLook: MapPicture['lookOf'];
  innerLook: MapPicture['lookOf'];
  startedAt: number;
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);

function trace(context: CanvasRenderingContext2D, {x, y, w, h, radius}: MapShape): void {
  context.beginPath();
  context.roundRect(x, y, w, h, radius);
}

/**
 * Draws the map on a canvas, and what is being pointed at on a second one above it, so that moving
 * the pointer never costs a repaint of thousands of tiles.
 */
export class TreeMapSurface {
  private readonly painter: CanvasPainter;
  private readonly base: CanvasRenderingContext2D;
  private readonly marks: CanvasRenderingContext2D;
  private picture: MapPicture | null = null;
  private highlight: MapHighlight = {
    chosen: [],
    shadeOthers: false,
    picked: null,
    pointed: null,
    related: [],
  };
  private dive: Dive | null = null;
  private frame = 0;

  constructor(host: HTMLElement, icons: CanvasIcons) {
    this.painter = new CanvasPainter(host, icons, () => {
      if (!this.dive) this.schedule();
    });
    this.base = this.painter.addLayer();
    this.marks = this.painter.addLayer();
  }

  destroy(): void {
    this.painter.window.cancelAnimationFrame(this.frame);
    this.painter.destroy();
  }

  get isMoving(): boolean {
    return this.dive !== null;
  }

  /** Shows a map, moving there from the one before it when asked to. */
  show(picture: MapPicture, animated: boolean): void {
    const previous = this.picture;
    const resized =
      previous?.map.width !== picture.map.width || previous.map.height !== picture.map.height;
    this.picture = picture;
    this.painter.sharpenFor(picture.scale);
    const plan = previous && animated && !resized ? planDive(previous.map, picture.map) : null;
    this.dive = plan && {
      ...plan,
      outerLook: (plan.inward ? previous! : picture).lookOf,
      innerLook: (plan.inward ? picture : previous!).lookOf,
      startedAt: this.painter.window.performance.now(),
    };
    this.requestIcons(picture);
    this.schedule();
  }

  setHighlight(highlight: MapHighlight): void {
    this.highlight = highlight;
    if (!this.dive) this.paintMarks();
  }

  /** The largest tiles are what is looked at first, so their pictures come first. */
  private requestIcons({map, lookOf}: MapPicture): void {
    const smallest = smallestPictureTile(this.painter.pixelRatio);
    const boxes = map.boxes.filter(box => box.header > 0).map(box => box.trunk[0]);
    const tiles = map.tiles
      .filter(tile => Math.min(tile.w, tile.h) >= smallest)
      .sort((left, right) => right.w * right.h - left.w * left.h)
      .map(tile => tile.node);
    for (const node of [...boxes, ...tiles]) this.painter.requestIcon(lookOf(node));
  }

  private schedule(): void {
    if (this.frame !== 0) return;
    this.frame = this.painter.window.requestAnimationFrame(now => {
      this.frame = 0;
      this.paint(now);
    });
  }

  private paint(now: number): void {
    const {picture, dive} = this;
    if (!picture) return;
    const {width, height} = picture.map;
    this.painter.clear(this.base, width, height);
    if (dive) {
      const done = Math.min(1, (now - dive.startedAt) / DIVE_MS);
      if (done < 1) {
        this.painter.clear(this.marks, width, height);
        this.paintDive(dive, easeInOut(dive.inward ? done : 1 - done));
        this.schedule();
        return;
      }
      this.dive = null;
    }
    this.paintBoxes(picture.map.boxes);
    for (const tile of picture.map.tiles) this.paintTile(picture.lookOf, tile, tile);
    this.paintHeaders(picture);
    this.paintMarks();
  }

  /** `share` goes from 0 on the outer map to 1 on the inner one. */
  private paintDive(dive: Dive, share: number): void {
    const {outer, inner, entered, origins, others, outerLook, innerLook} = dive;
    const context = this.base;
    const whole = {x: 0, y: 0, w: outer.width, h: outer.height};
    const seen = rectBetween(whole, entered, share);

    context.globalAlpha = 1 - share;
    this.paintBoxes(outer.boxes, box => projected(box, seen, whole));
    for (const tile of others) {
      this.paintTile(outerLook, tile, projected(tile, seen, whole), false);
    }
    context.globalAlpha = share;
    this.paintBoxes(inner.boxes, box =>
      projected(projected(box, whole, entered), seen, whole),
    );
    context.globalAlpha = 1;
    inner.tiles.forEach((tile, index) => {
      const origin = origins[index];
      const moved = projected(origin, seen, whole);
      const arrived = projected(origin, entered, whole);
      const rect = {
        x: moved.x + (tile.x - arrived.x) * share,
        y: moved.y + (tile.y - arrived.y) * share,
        w: Math.max(0, moved.w + (tile.w - arrived.w) * share),
        h: Math.max(0, moved.h + (tile.h - arrived.h) * share),
      };
      this.paintTile(innerLook, tile, rect, false);
    });
  }

  private paintBoxes(
    boxes: readonly MapBox[],
    placed: (box: MapBox) => MapRect = box => box,
  ): void {
    const context = this.base;
    const {panel, panelAlt, border} = this.painter.theme;
    for (const box of boxes) {
      const shape = boxShape(box, placed(box));
      if (!shape) continue;
      trace(context, shape);
      const isNamed = box.header > 0;
      context.fillStyle = isNamed ? panel : panelAlt;
      context.fill();
      if (!isNamed) continue;
      context.strokeStyle = border;
      context.lineWidth = 1;
      context.stroke();
    }
  }

  private paintTile(
    lookOf: MapPicture['lookOf'],
    tile: MapTile,
    rect: MapRect,
    withText = true,
  ): void {
    if (rect.w <= 0 || rect.h <= 0) return;
    const {width, height} = this.picture!.map;
    if (rect.x > width || rect.y > height || rect.x + rect.w < 0 || rect.y + rect.h < 0) return;
    const context = this.base;
    const {pixelRatio} = this.painter;
    const look = lookOf(tile.node);
    const shape = tileShape(rect, pixelRatio);
    context.fillStyle = look.fill;
    if (shape.radius === 0) {
      context.fillRect(shape.x, shape.y, shape.w, shape.h);
      return;
    }
    trace(context, shape);
    context.fill();
    const content = tileContent(rect, look.value.length, pixelRatio);
    this.painter.content(context, content, look, look.ink, look.ink, withText);
  }

  private paintHeaders({map, lookOf}: MapPicture): void {
    const {theme, pixelRatio} = this.painter;
    for (const box of map.boxes) {
      if (box.header === 0) continue;
      const look = lookOf(box.trunk[0]);
      const name = box.trunk.map(node => lookOf(node).name).join(' › ');
      this.painter.content(
        this.base,
        headerContent(box, look.value.length, pixelRatio),
        {...look, name},
        theme.text,
        theme.textDim,
      );
    }
  }

  private paintMarks(): void {
    const {picture, marks: context} = this;
    if (!picture) return;
    const {theme} = this.painter;
    const {width, height} = picture.map;
    this.painter.clear(context, width, height);
    const {chosen, shadeOthers, picked, pointed, related} = this.highlight;
    if (shadeOthers) {
      context.globalAlpha = 0.66;
      context.fillStyle = theme.bg;
      context.fillRect(0, 0, width, height);
      context.globalAlpha = 1;
      for (const {x, y, w, h} of chosen) context.clearRect(x, y, w, h);
    }
    const ring = (rect: MapRect, lineWidth: number) => {
      context.lineWidth = lineWidth;
      trace(context, ringShape(rect, lineWidth));
      context.stroke();
    };
    context.strokeStyle = theme.text;
    for (const rect of chosen) ring(rect, 1);
    context.globalAlpha = 0.6;
    for (const rect of related) ring(rect, 1);
    context.globalAlpha = 1;
    if (picked) ring(picked, 2.5);
    if (pointed) ring(pointed, 2);
  }
}
