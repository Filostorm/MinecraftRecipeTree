import type {BubbleRoom, PlacedBubble} from './bubbleField.ts';

/** Which part of the bubbles is on screen: what lies in the middle of it, and how much enlarged. */
export interface Camera {
  x: number;
  y: number;
  zoom: number;
}

export interface Point {
  x: number;
  y: number;
}

const EDGE = 8;
/** Zoomed in all the way, even the smallest bubble shows its picture, its amount and its name. */
const READABLE_RADIUS = 34;
const LEAST_ZOOM = 0.4;

/** Everything in view, no larger than it was laid out. */
export function fittingCamera(bubbles: readonly PlacedBubble[], room: BubbleRoom): Camera {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const {x, y, radius} of bubbles) {
    left = Math.min(left, x - radius);
    top = Math.min(top, y - radius);
    right = Math.max(right, x + radius);
    bottom = Math.max(bottom, y + radius);
  }
  if (left >= right) return {x: 0, y: 0, zoom: 1};
  return {
    x: (left + right) / 2,
    y: (top + bottom) / 2,
    zoom: Math.min(
      1,
      (room.width - EDGE * 2) / (right - left),
      (room.height - EDGE * 2) / (bottom - top),
    ),
  };
}

export function toScreen({x, y}: Point, camera: Camera, room: BubbleRoom): Point {
  return {
    x: (x - camera.x) * camera.zoom + room.width / 2,
    y: (y - camera.y) * camera.zoom + room.height / 2,
  };
}

export function toWorld({x, y}: Point, camera: Camera, room: BubbleRoom): Point {
  return {
    x: (x - room.width / 2) / camera.zoom + camera.x,
    y: (y - room.height / 2) / camera.zoom + camera.y,
  };
}

/** Enlarges what is around `point`, which itself stays where it is on screen. */
export function zoomedAt(
  camera: Camera,
  factor: number,
  point: Point,
  room: BubbleRoom,
  smallestRadius: number,
): Camera {
  const most = Math.max(4, READABLE_RADIUS / Math.max(1, smallestRadius));
  const zoom = Math.min(most, Math.max(LEAST_ZOOM, camera.zoom * factor));
  const fixed = toWorld(point, camera, room);
  return {
    x: fixed.x - (point.x - room.width / 2) / zoom,
    y: fixed.y - (point.y - room.height / 2) / zoom,
    zoom,
  };
}

/** Moves with a finger, but never so far that nothing is left on screen. */
export function pannedBy(
  camera: Camera,
  {x, y}: Point,
  bubbles: readonly PlacedBubble[],
): Camera {
  const furthest = (along: 'x' | 'y') =>
    bubbles.reduce((most, bubble) => Math.max(most, Math.abs(bubble[along]) + bubble.radius), 0);
  const kept = (value: number, most: number) => Math.min(most, Math.max(-most, value));
  return {
    x: kept(camera.x - x / camera.zoom, furthest('x')),
    y: kept(camera.y - y / camera.zoom, furthest('y')),
    zoom: camera.zoom,
  };
}

/** The bubble at a point of the screen, or the closest one within `reach` of it. */
export function bubbleAt<Placed extends PlacedBubble>(
  bubbles: readonly Placed[],
  point: Point,
  camera: Camera,
  room: BubbleRoom,
  reach: number,
): Placed | null {
  const {x, y} = toWorld(point, camera, room);
  let closest: Placed | null = null;
  let least = reach / camera.zoom;
  for (const bubble of bubbles) {
    const distance = Math.hypot(bubble.x - x, bubble.y - y) - bubble.radius;
    if (distance >= least) continue;
    least = distance;
    closest = bubble;
  }
  return closest;
}

/** How much of the way to where it is going the camera covers with every tick. */
const SPEED = 0.14;
/** Brought into view, a bubble is large enough to show what it is and how many. */
const REVEALED_RADIUS = 26;

/** What is left of the speed of a map let go in motion after every tick, as in the phone's lists. */
const GLIDE = 0.967;
const TICK_MS = 1000 / 60;
/** In units per millisecond: any slower is standing still. */
const STANDSTILL = 0.02;

/** The camera of the bubble map, which keeps everything in view until someone looks around. */
export class RovingCamera {
  /** Called when it starts or stops keeping everything in view by itself. */
  onFollowChange: (isFollowing: boolean) => void = () => {};
  room: BubbleRoom = {width: 0, height: 0};
  view: Camera = {x: 0, y: 0, zoom: 1};
  /** The bubbles where they are, as large as they are going to be. */
  private readonly bubbles: () => readonly PlacedBubble[];
  /** Where it is going: to one place, or wherever everything is in view. */
  private destination: Camera | 'everything' | null = 'everything';
  private speed: Point = {x: 0, y: 0};
  /** It showed everything until a bubble was revealed, and nobody has moved it since. */
  private followsAfter = false;

  constructor(bubbles: () => readonly PlacedBubble[]) {
    this.bubbles = bubbles;
  }

  panBy(by: Point): void {
    this.lookAt(pannedBy(this.view, by, this.bubbles()));
  }

  /** Lets go of it in motion, at a speed in units per millisecond. */
  glide(speed: Point): void {
    this.speed = speed;
  }

  zoomBy(factor: number, point: Point): void {
    const smallest = this.bubbles().reduce((least, {radius}) => Math.min(least, radius), Infinity);
    this.lookAt(zoomedAt(this.view, factor, point, this.room, smallest));
  }

  /** Goes back to keeping everything in view. */
  fit(): void {
    this.followsAfter = false;
    this.setDestination('everything');
  }

  /**
   * Brings a bubble into the clear part of the map, which something may cover from `clearHeight` on,
   * and enlarges it to the radius it is to have there at least. One in plain sight stays put.
   */
  reveal(bubble: PlacedBubble, clearHeight: number, leastRadius = REVEALED_RADIUS): void {
    const {width, height} = this.room;
    const {view} = this;
    const {x, y} = toScreen(bubble, view, this.room);
    const radius = bubble.radius * view.zoom;
    // With everything in view, the outermost bubbles lie right at the edge.
    const margin = radius + EDGE - 1;
    const isInSight =
      radius >= leastRadius / 2 &&
      x > margin &&
      y > margin &&
      x < width - margin &&
      y < clearHeight - margin;
    if (isInSight) return;
    const largest = Math.max(REVEALED_RADIUS, Math.min(width, clearHeight) / 2 - EDGE);
    const zoom =
      Math.min(largest, Math.max(radius, leastRadius)) / Math.max(1, bubble.radius);
    const wasFollowing = this.destination === 'everything';
    this.setDestination({x: bubble.x, y: bubble.y + (height - clearHeight) / 2 / zoom, zoom});
    this.followsAfter ||= wasFollowing;
  }

  /** The revealed bubble does not matter any more: shows everything again if it did before. */
  release(): void {
    if (this.followsAfter) this.fit();
  }

  /** What it is going to show once it is there. */
  get aim(): Camera {
    return this.goal() ?? this.view;
  }

  /** Is where it is going at once. */
  arrive(): void {
    this.view = this.aim;
    if (this.destination !== 'everything') this.destination = null;
  }

  /** Moves on by a sixtieth of a second, and says whether it has further to go. */
  tick(): boolean {
    const goal = this.goal();
    if (!goal) return this.glideOn();
    const {view} = this;
    const isThere =
      Math.abs(goal.x - view.x) * goal.zoom < 0.2 &&
      Math.abs(goal.y - view.y) * goal.zoom < 0.2 &&
      Math.abs(goal.zoom / view.zoom - 1) < 0.001;
    if (isThere) {
      this.arrive();
      return false;
    }
    this.view = {
      x: view.x + (goal.x - view.x) * SPEED,
      y: view.y + (goal.y - view.y) * SPEED,
      zoom: view.zoom * (goal.zoom / view.zoom) ** SPEED,
    };
    return true;
  }

  private glideOn(): boolean {
    const {x, y} = this.speed;
    if (Math.hypot(x, y) < STANDSTILL) return false;
    this.view = pannedBy(this.view, {x: x * TICK_MS, y: y * TICK_MS}, this.bubbles());
    this.speed = {x: x * GLIDE, y: y * GLIDE};
    return true;
  }

  private goal(): Camera | null {
    return this.destination === 'everything'
      ? fittingCamera(this.bubbles(), this.room)
      : this.destination;
  }

  private lookAt(view: Camera): void {
    this.followsAfter = false;
    this.setDestination(null);
    this.view = view;
  }

  private setDestination(destination: Camera | 'everything' | null): void {
    this.speed = {x: 0, y: 0};
    const wasFollowing = this.destination === 'everything';
    this.destination = destination;
    const isFollowing = destination === 'everything';
    if (isFollowing !== wasFollowing) this.onFollowChange(isFollowing);
  }
}
