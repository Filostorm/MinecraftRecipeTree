import type {Camera} from './bubbleCamera.ts';
import type {BubbleRoom, PlacedBubble} from './bubbleField.ts';
import {bubbleContent} from './bubbleLabels.ts';
import {badgeOn, broughtOut, circleOf, insideOf, type Circle} from './bubbleStage.ts';
import type {MapContent} from './treeMapLabels.ts';
import type {BubbleLook} from './treeMapLook.ts';

/** Where a bubble comes from, seen from its place on screen. */
export interface BubbleStart {
  x: number;
  y: number;
  /** How large it was, against how large it is going to be. */
  scale: number;
}

export interface DrawnBubble {
  id: string;
  circle: Circle;
  look: BubbleLook;
  /** What it shows and its badge, measured from its middle. */
  content: MapContent;
  badge: Circle | null;
  /** Or null for one that stays where it was. */
  start: BubbleStart | null;
}

/**
 * The bubbles for a screen without a canvas, where each is a view of its own. They are laid out
 * once, where they come to rest, and the phone glides them there by itself. Looking around moves
 * all of them as one, until so much else is in view that they are laid out anew.
 */
export interface BubbleScene {
  camera: Camera;
  /** The largest first, which are what is looked at first. */
  bubbles: DrawnBubble[];
  /** Everything there is, and not just what is on screen or near it. */
  isComplete: boolean;
}

export interface BubbleSceneOptions {
  /** The bubbles at rest. */
  placed: readonly PlacedBubble[];
  lookOf(id: string): BubbleLook;
  camera: Camera;
  room: BubbleRoom;
  pixelRatio: number;
  /** Where a bubble was until now, or came out of, and null when it is not to move. */
  startOf(id: string): Pick<PlacedBubble, 'x' | 'y' | 'radius'> | null;
  /** The scene before, whose bubbles are taken over where nothing about them has changed. */
  previous: BubbleScene | null;
}

/** How far around the screen bubbles are laid out too, as a part of its size. */
const MARGIN = 0.5;
/** Nothing is ever quite gone, as a view without a size cannot grow back. */
const SPECK = 0.001;

export function sceneOf({
  placed,
  lookOf,
  camera,
  room,
  pixelRatio,
  startOf,
  previous,
}: BubbleSceneOptions): BubbleScene {
  const before = new Map(previous?.bubbles.map(bubble => [bubble.id, bubble]));
  const bubbles: DrawnBubble[] = [];
  for (const bubble of placed) {
    const circle = circleOf(bubble, camera, room);
    if (!isNear(circle, room)) continue;
    const {radius} = circle;
    const look = lookOf(bubble.id);
    const from = startOf(bubble.id);
    const start = from && {
      x: (from.x - bubble.x) * camera.zoom,
      y: (from.y - bubble.y) * camera.zoom,
      scale: Math.max(SPECK, from.radius / Math.max(SPECK, bubble.radius)),
    };
    const drawn: DrawnBubble = {
      id: bubble.id,
      circle,
      look,
      content: contentOf(look, radius, pixelRatio),
      badge: look.canOpen ? badgeOn(radius, placed.length) : null,
      start: start && isWorthMoving(start) ? start : null,
    };
    const same = before.get(bubble.id);
    bubbles.push(same && isAlike(same, drawn) ? same : drawn);
  }
  bubbles.sort((one, other) => other.circle.radius - one.circle.radius);
  return {camera, bubbles, isComplete: bubbles.length === placed.length};
}

/** One that is too small to be told in a crowd, large enough for its picture. */
export function enlarged(bubble: DrawnBubble, pixelRatio: number): DrawnBubble {
  const circle = broughtOut(bubble.circle);
  const {start, look} = bubble;
  const growth = circle.radius / bubble.circle.radius;
  if (growth === 1) return bubble;
  return {
    ...bubble,
    circle,
    content: contentOf(look, circle.radius, pixelRatio),
    start: start && {...start, scale: Math.max(SPECK, Math.min(1, start.scale / growth))},
  };
}

/** Whether another part of the map is in view than was laid out, or in quite another size. */
export function isOutOfDate(
  {camera: laid, isComplete}: BubbleScene,
  camera: Camera,
  room: BubbleRoom,
): boolean {
  if (isComplete) return false;
  const misses = (along: 'x' | 'y', length: number) =>
    Math.abs(camera[along] - laid[along]) + length / 2 / camera.zoom >
    (length * (0.5 + MARGIN)) / laid.zoom;
  return misses('x', room.width) || misses('y', room.height);
}

function contentOf({value, name}: BubbleLook, radius: number, pixelRatio: number): MapContent {
  return bubbleContent(insideOf(radius), {value: value.length, name: name.length}, pixelRatio);
}

function isNear({x, y, radius}: Circle, {width, height}: BubbleRoom): boolean {
  return (
    x + radius >= -width * MARGIN &&
    y + radius >= -height * MARGIN &&
    x - radius <= width * (1 + MARGIN) &&
    y - radius <= height * (1 + MARGIN)
  );
}

function isWorthMoving({x, y, scale}: BubbleStart): boolean {
  return Math.abs(x) > 0.5 || Math.abs(y) > 0.5 || Math.abs(scale - 1) > 0.02;
}

function isAlike(one: DrawnBubble, other: DrawnBubble): boolean {
  if (one.start || other.start) return false;
  const [a, b] = [one.circle, other.circle];
  return (
    Math.abs(a.x - b.x) < 0.05 &&
    Math.abs(a.y - b.y) < 0.05 &&
    Math.abs(a.radius - b.radius) < 0.05 &&
    Boolean(one.badge) === Boolean(other.badge) &&
    isSameLook(one.look, other.look)
  );
}

function isSameLook(one: BubbleLook, other: BubbleLook): boolean {
  return (
    one === other ||
    (one.value === other.value &&
      one.fill === other.fill &&
      one.ink === other.ink &&
      one.name === other.name &&
      one.icon === other.icon &&
      one.open === other.open &&
      one.canOpen === other.canOpen)
  );
}
