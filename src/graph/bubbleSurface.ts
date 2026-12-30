import {bubbleAt, RovingCamera, type Point} from './bubbleCamera';
import type {BubbleField, BubbleRoom, PlacedBubble} from './bubbleField';
import {bubbleContent} from './bubbleLabels';
import type {BubbleLink, BubbleMap} from './bubbleMap';
import {
  badgeOn,
  broughtOut,
  circleOf,
  companyOf,
  FEW_BUBBLES,
  grownBubbles,
  insideOf,
  lineBetween,
  linksOf,
  strengthOfOthers,
  TickClock,
  tiesOf,
  type Circle,
} from './bubbleStage';
import type {CanvasIcons} from './canvasIcons';
import {CanvasPainter} from './canvasPainter';
import type {IndexedItem} from './treeMapIndex';
import {smallestPictureTile, type MapContent} from './treeMapLabels';
import type {BubbleLook} from './treeMapLook';

export interface BubblePicture {
  map: BubbleMap;
  lookOf(item: IndexedItem): BubbleLook;
  room: BubbleRoom;
  /** How much larger than its layout the map is shown. */
  scale: number;
}

interface ShownBubble {
  id: string;
  item: IndexedItem;
  placed: PlacedBubble;
  look: BubbleLook;
}

/** Bubbles painted in one go, because they share their colour and how strongly they show. */
interface Batch {
  color: string;
  strength: number;
  bubbles: ShownBubble[];
}

interface Ripple {
  placed: PlacedBubble;
  startedAt: number;
}

const RIPPLE_MS = 900;
const FULL_CIRCLE = 2 * Math.PI;

function movedTo({icon, value, name}: MapContent, {x, y}: Point): MapContent {
  const shift = <Part extends Point>(part: Part | null) =>
    part && {...part, x: part.x + x, y: part.y + y};
  return {icon: shift(icon), value: shift(value), name: shift(name)};
}

/**
 * Draws the bubbles on a canvas while they move, and stops as soon as they lie still. It also holds
 * the camera, so that looking around never has to go through the rest of the page.
 */
export class BubbleSurface {
  readonly camera: RovingCamera;
  private readonly field: BubbleField;
  private readonly painter: CanvasPainter;
  private readonly base: CanvasRenderingContext2D;
  private readonly marks: CanvasRenderingContext2D;
  private readonly stillness: boolean;
  private picture: BubblePicture | null = null;
  private shown: ShownBubble[] = [];
  private byId = new Map<string, ShownBubble>();
  private batches: Batch[] = [];
  /** The chosen bubble and all it is linked to, when they are too small to be told in a crowd. */
  private company: ShownBubble[] = [];
  private ripples: Ripple[] = [];
  private lastLooks = new Map<string, BubbleLook>();
  private chosen: string | null = null;
  private pointed: string | null = null;
  private readonly clock = new TickClock();
  private frame = 0;

  constructor(host: HTMLElement, icons: CanvasIcons, field: BubbleField, stillness: boolean) {
    this.field = field;
    this.stillness = stillness;
    this.camera = new RovingCamera(() =>
      field.bubbles.map(({id, x, y, isTravelling}) => ({
        id,
        x,
        y,
        radius: field.targetOf(id),
        isTravelling,
      })),
    );
    this.painter = new CanvasPainter(host, icons, () => this.schedule());
    this.base = this.painter.addLayer();
    this.marks = this.painter.addLayer();
  }

  destroy(): void {
    this.painter.window.cancelAnimationFrame(this.frame);
    this.painter.destroy();
  }

  show(picture: BubblePicture): void {
    const previous = this.picture;
    this.picture = picture;
    this.camera.room = picture.room;
    this.painter.sharpenFor(picture.scale);
    this.field.show(picture.map.bubbles, picture.room, tiesOf(picture.map));
    if (this.stillness) this.field.settle();

    this.shown = picture.map.bubbles.map(({id, item}) => ({
      id,
      item,
      placed: this.field.find(id)!,
      look: picture.lookOf(item),
    }));
    this.byId = new Map(this.shown.map(bubble => [bubble.id, bubble]));
    for (const bubble of this.shown) {
      this.lastLooks.set(bubble.id, bubble.look);
      this.painter.requestIcon(bubble.look);
    }
    if (!previous) this.camera.arrive();
    else if (!this.stillness) this.ripple(grownBubbles(previous.map, picture.map));
    this.batch();
    this.schedule();
  }

  /** Brings out one item with what it is made from and goes into, and marks the one pointed at. */
  setHighlight(chosen: string | null, pointed: string | null): void {
    const isOtherChoice = chosen !== this.chosen;
    this.chosen = chosen;
    this.pointed = pointed;
    if (isOtherChoice) {
      this.batch();
      this.schedule();
    } else if (this.frame === 0) {
      this.paintMarks(this.painter.window.performance.now());
    }
  }

  find(point: Point, reach: number): IndexedItem | null {
    if (!this.picture) return null;
    const enlarged = this.company.findLast(({placed}) => {
      const circle = this.enlargedCircle(placed);
      return circle && Math.hypot(point.x - circle.x, point.y - circle.y) <= circle.radius;
    });
    if (enlarged) return enlarged.item;
    const found = bubbleAt(this.field.bubbles, point, this.camera.view, this.picture.room, reach);
    return found && (this.byId.get(found.id)?.item ?? null);
  }

  /** Where a bubble is on screen. */
  locate(id: string): Circle | null {
    const bubble = this.byId.get(id);
    if (!bubble || !this.picture) return null;
    return circleOf(bubble.placed, this.camera.view, this.picture.room);
  }

  panBy(by: Point): void {
    this.camera.panBy(by);
    this.schedule();
  }

  zoomBy(factor: number, point: Point): void {
    this.camera.zoomBy(factor, point);
    this.schedule();
  }

  fit(): void {
    this.camera.fit();
    this.goThere();
  }

  /** Brings a bubble into the part of the map that nothing covers. */
  reveal(id: string, clearHeight: number, leastRadius?: number): void {
    const bubble = this.byId.get(id);
    if (!bubble) return;
    this.camera.reveal({...bubble.placed, radius: this.field.targetOf(id)}, clearHeight, leastRadius);
    this.goThere();
  }

  /** Shows everything again, unless somebody has moved the map. */
  release(): void {
    this.camera.release();
    this.goThere();
  }

  private goThere(): void {
    if (this.stillness) this.camera.arrive();
    this.schedule();
  }

  private ripple(ids: readonly string[]): void {
    const startedAt = this.painter.window.performance.now();
    this.ripples = ids.map(id => ({placed: this.field.find(id)!, startedAt}));
  }

  private batch(): void {
    const {length: count} = this.shown;
    const links = this.picture?.map.links ?? [];
    const company = companyOf(links, this.chosen);
    const faint = this.chosen === null ? 1 : strengthOfOthers(count);
    this.company =
      faint < 1 && count > FEW_BUBBLES ? this.shown.filter(({id}) => company.has(id)) : [];
    const batches = new Map<string, Batch>();
    for (const bubble of this.shown) {
      const strength = company.has(bubble.id) ? 1 : faint;
      const key = `${bubble.look.fill} ${strength}`;
      const batch = batches.get(key);
      if (batch) batch.bubbles.push(bubble);
      else batches.set(key, {color: bubble.look.fill, strength, bubbles: [bubble]});
    }
    this.batches = [...batches.values()];
  }

  private schedule(): void {
    if (this.frame !== 0) return;
    this.frame = this.painter.window.requestAnimationFrame(this.next);
  }

  private readonly next = (now: number): void => {
    this.frame = 0;
    if (!this.picture) return;
    const ticks = this.clock.ticksAt(now);
    // Too early for the next tick, so it is not known yet whether anything still moves.
    let isMoving = ticks === 0;
    for (let tick = 0; tick < ticks; tick += 1) {
      const fieldMoves = this.field.tick();
      isMoving = this.camera.tick() || fieldMoves;
    }
    this.ripples = this.ripples.filter(({startedAt}) => now - startedAt < RIPPLE_MS);
    this.paint(now);
    if (isMoving || this.ripples.length > 0) this.schedule();
  };

  private paint(now: number): void {
    const {base: context, painter, picture} = this;
    const {room} = picture!;
    painter.clear(context, room.width, room.height);
    if (this.shown.length <= FEW_BUBBLES) {
      this.paintLinks(context, picture!.map.links, painter.theme.border, 1.5);
    }
    this.paintDeparting();
    const inPlace = (placed: PlacedBubble) => (placed.isTravelling ? null : this.circle(placed));
    for (const batch of this.batches) this.paintCircles(context, batch, inPlace);
    for (const {strength, bubbles} of this.batches) {
      context.globalAlpha = strength;
      for (const bubble of bubbles) this.paintContent(context, bubble, inPlace(bubble.placed));
    }
    for (const batch of this.batches) {
      for (const bubble of batch.bubbles) {
        if (!bubble.placed.isTravelling) continue;
        const circle = this.circle(bubble.placed);
        this.paintCircles(context, {...batch, bubbles: [bubble]}, () => circle);
        context.globalAlpha = batch.strength;
        this.paintContent(context, bubble, circle);
      }
    }
    context.globalAlpha = 1;
    this.paintMarks(now);
  }

  /** A circle on screen, or null when it is out of sight. */
  private circle(placed: PlacedBubble): Circle | null {
    const {room} = this.picture!;
    const circle = circleOf(placed, this.camera.view, room);
    const {x, y, radius} = circle;
    const isOut =
      x + radius < 0 || y + radius < 0 || x - radius > room.width || y - radius > room.height;
    return isOut ? null : circle;
  }

  private enlargedCircle(placed: PlacedBubble): Circle | null {
    const circle = this.circle(placed);
    return circle && broughtOut(circle);
  }

  private paintCircles(
    context: CanvasRenderingContext2D,
    {color, strength, bubbles}: Batch,
    whereIs: (placed: PlacedBubble) => Circle | null,
  ): void {
    const {theme} = this.painter;
    const discs = bubbles.flatMap(({placed, look}) => {
      const circle = whereIs(placed);
      return circle ? [{...circle, open: look.open}] : [];
    });
    const fill = (style: string, alpha: number, circles: readonly Circle[]) => {
      context.fillStyle = style;
      context.globalAlpha = alpha;
      context.beginPath();
      for (const {x, y, radius} of circles) {
        context.moveTo(x + radius, y);
        context.arc(x, y, radius, 0, FULL_CIRCLE);
      }
      context.fill();
    };
    // A faint bubble hides the lines behind it all the same.
    if (strength < 1) fill(theme.bg, 1, discs);
    // The coldest colour is close to the background, so each has a thin edge.
    fill(theme.border, strength, discs.map(disc => ({...disc, radius: disc.radius + 1})));
    fill(color, strength, discs);

    // What is crafted is a ring in its colour, and what is crafted in part is filled up to how much
    // of it there still is to get.
    const hollow = discs
      .filter(({open}) => open < 1)
      .map(disc => ({...disc, radius: insideOf(disc.radius)}));
    if (hollow.length === 0) return;
    fill(theme.panel, strength, hollow);
    context.fillStyle = color;
    context.globalAlpha = strength * 0.6;
    context.beginPath();
    for (const {x, y, radius, open} of hollow) {
      if (open === 0) continue;
      const angle = Math.asin(1 - 2 * open);
      context.moveTo(x + Math.cos(angle) * radius, y + Math.sin(angle) * radius);
      context.arc(x, y, radius, angle, Math.PI - angle);
    }
    context.fill();
  }

  private paintDeparting(): void {
    const {base: context, field} = this;
    context.globalAlpha = 0.5;
    for (const placed of field.departing) {
      const circle = this.circle(placed);
      const look = this.lastLooks.get(placed.id);
      if (!circle || !look) continue;
      context.fillStyle = look.fill;
      context.beginPath();
      context.arc(circle.x, circle.y, circle.radius, 0, FULL_CIRCLE);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  private paintContent(
    context: CanvasRenderingContext2D,
    {look}: ShownBubble,
    circle: Circle | null,
  ): void {
    const {painter} = this;
    const {theme, pixelRatio} = painter;
    if (!circle || circle.radius * 2 < smallestPictureTile(pixelRatio)) return;
    const lengths = {value: look.value.length, name: look.name.length};
    const content = bubbleContent(insideOf(circle.radius), lengths, pixelRatio);
    const ink = look.open < 1 ? theme.text : look.ink;
    painter.content(context, movedTo(content, circle), look, ink, ink);
    const badge = look.canOpen ? badgeOn(circle.radius, this.shown.length) : null;
    if (!badge) return;

    const size = badge.radius;
    const x = circle.x + badge.x;
    const y = circle.y + badge.y;
    context.fillStyle = theme.accent;
    context.beginPath();
    context.arc(x, y, size, 0, FULL_CIRCLE);
    context.fill();
    context.strokeStyle = theme.bg;
    context.lineWidth = Math.max(1.5, size * 0.24);
    context.beginPath();
    context.moveTo(x - size * 0.5, y);
    context.lineTo(x + size * 0.5, y);
    context.moveTo(x, y - size * 0.5);
    context.lineTo(x, y + size * 0.5);
    context.stroke();
  }

  private paintLinks(
    context: CanvasRenderingContext2D,
    links: readonly BubbleLink[],
    color: string,
    width: number,
  ): void {
    const {room} = this.picture!;
    context.strokeStyle = color;
    context.lineWidth = width;
    context.beginPath();
    for (const {into, from} of links) {
      const one = this.byId.get(into)?.placed;
      const other = this.byId.get(from)?.placed;
      if (!one || !other) continue;
      const {view} = this.camera;
      const line = lineBetween(circleOf(one, view, room), circleOf(other, view, room));
      if (!line) continue;
      context.moveTo(line[0].x, line[0].y);
      context.lineTo(line[1].x, line[1].y);
    }
    context.stroke();
  }

  private paintMarks(now: number): void {
    const {marks: context, painter, picture} = this;
    if (!picture) return;
    const {theme} = painter;
    painter.clear(context, picture.room.width, picture.room.height);

    const ring = (id: string | null, color: string, width: number, apart: number) => {
      const bubble = id === null ? undefined : this.byId.get(id);
      const isBroughtOut = bubble !== undefined && this.company.includes(bubble);
      const circle =
        bubble && (isBroughtOut ? this.enlargedCircle(bubble.placed) : this.circle(bubble.placed));
      if (!circle) return;
      context.strokeStyle = color;
      context.lineWidth = width;
      context.beginPath();
      context.arc(circle.x, circle.y, circle.radius + apart, 0, FULL_CIRCLE);
      context.stroke();
    };
    context.globalAlpha = 0.65;
    const isLinkedAlready = this.pointed === this.chosen;
    this.paintLinks(context, linksOf(picture.map.links, this.chosen), theme.text, 1.5);
    if (!isLinkedAlready) {
      this.paintLinks(context, linksOf(picture.map.links, this.pointed), theme.textDim, 1.5);
    }
    context.globalAlpha = 1;
    for (const bubble of this.company) {
      const circle = this.enlargedCircle(bubble.placed);
      if (!circle) continue;
      const batch = {color: bubble.look.fill, strength: 1, bubbles: [bubble]};
      this.paintCircles(context, batch, () => circle);
      this.paintContent(context, bubble, circle);
      ring(bubble.id, theme.bg, 2, 1);
    }
    ring(this.shown[0]?.id ?? null, theme.accent, 3, 1);
    ring(this.chosen, theme.text, 2.5, 2.5);
    if (!isLinkedAlready) ring(this.pointed, theme.text, 2, 1.5);

    for (const {placed, startedAt} of this.ripples) {
      const circle = this.circle(placed);
      if (!circle) continue;
      const share = Math.min(1, Math.max(0, (now - startedAt) / RIPPLE_MS));
      context.globalAlpha = 0.8 * (1 - share) ** 2;
      context.strokeStyle = theme.accent;
      context.lineWidth = 2.5;
      context.beginPath();
      context.arc(circle.x, circle.y, circle.radius + 2 + 16 * (1 - (1 - share) ** 3), 0, FULL_CIRCLE);
      context.stroke();
    }
    context.globalAlpha = 1;
  }
}
