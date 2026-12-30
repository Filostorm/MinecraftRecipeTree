import type {BubbleRoom, PlacedBubble} from './bubbleField.ts';
import type {BubbleLink, BubbleMap} from './bubbleMap.ts';
import {toScreen, type Camera, type Point} from './bubbleCamera.ts';

/** What the canvas of the website and the views of the app both go by to show the bubbles. */

export interface Circle extends Point {
  radius: number;
}

/** Among this many bubbles the lines between them can be told apart. */
export const FEW_BUBBLES = 40;
/** Among more than this, looking for the best places would take longer than it is worth. */
const WORTH_UNTANGLING = 80;
/** In a crowd, whatever has nothing to do with the chosen bubble steps back. */
const CROWD = 14;
/** Among hundreds, what the chosen item is made from and goes into is brought out at this size. */
const BROUGHT_OUT_RADIUS = 13;
/** The least radius a bubble has on screen for a badge that says it can be given a recipe. */
const ROOM_FOR_BADGE = 19;
const ROOM_FOR_BADGE_AMONG_FEW = 12;
const MOST_RIPPLES = 24;

/** How strongly the others still show while one of this many bubbles is chosen. */
export function strengthOfOthers(count: number): number {
  if (count <= CROWD) return 1;
  return count <= FEW_BUBBLES ? 0.42 : 0.22;
}

/** The links that decide which bubbles come to lie side by side. */
export function tiesOf({bubbles, links}: BubbleMap): readonly BubbleLink[] {
  return bubbles.length <= WORTH_UNTANGLING ? links : [];
}

/** The links between an item and those it is made from or goes into. */
export function linksOf(links: readonly BubbleLink[], id: string | null): BubbleLink[] {
  return id === null ? [] : links.filter(({into, from}) => into === id || from === id);
}

/** An item and every other one it is linked to. */
export function companyOf(links: readonly BubbleLink[], id: string | null): Set<string> {
  const company = new Set(linksOf(links, id).flatMap(({into, from}) => [into, from]));
  if (id !== null) company.add(id);
  return company;
}

/** A bubble on screen. */
export function circleOf(placed: PlacedBubble, camera: Camera, room: BubbleRoom): Circle {
  return {...toScreen(placed, camera, room), radius: placed.radius * camera.zoom};
}

/** The same for one that is brought out of a crowd, however small it is. */
export function broughtOut(circle: Circle): Circle {
  return {...circle, radius: Math.max(BROUGHT_OUT_RADIUS, circle.radius)};
}

/** Where the ring of a crafted item ends. */
export function insideOf(radius: number): number {
  return Math.max(0, radius - Math.min(4, Math.max(0.8, radius * 0.11)));
}

/** The badge on a bubble that can be given a recipe, measured from its middle. */
export function badgeOn(radius: number, count: number): Circle | null {
  if (radius < (count <= FEW_BUBBLES ? ROOM_FOR_BADGE_AMONG_FEW : ROOM_FOR_BADGE)) return null;
  return {
    x: radius * 0.74,
    y: radius * -0.74,
    radius: Math.min(10, Math.max(5.5, radius * 0.24)),
  };
}

/** The line from the edge of one bubble to that of another, or null when they touch. */
export function lineBetween(one: Circle, other: Circle): [Point, Point] | null {
  const length = Math.hypot(other.x - one.x, other.y - one.y);
  if (length <= one.radius + other.radius) return null;
  const along = {x: (other.x - one.x) / length, y: (other.y - one.y) / length};
  const at = (distance: number) => ({x: one.x + along.x * distance, y: one.y + along.y * distance});
  return [at(one.radius), at(length - other.radius)];
}

/** The bubbles a change of the tree asks more of, the largest first. */
export function grownBubbles(before: BubbleMap, after: BubbleMap): string[] {
  const amounts = new Map(before.bubbles.map(({id, item}) => [id, item.amount]));
  return after.bubbles
    .filter(({id, item}) => {
      const amount = amounts.get(id);
      return amount !== undefined && item.amount !== null && (amount ?? 0) < item.amount;
    })
    .sort((left, right) => right.size - left.size)
    .slice(0, MOST_RIPPLES)
    .map(({id}) => id);
}

const TICK_MS = 1000 / 60;
/** After a hiccup the bubbles go on from where they were instead of making up for it. */
const MOST_TICKS = 3;

/** Keeps the same pace, whether the screen shows sixty frames a second or twice as many. */
export class TickClock {
  private lastFrame = 0;
  private owed = 0;

  /** How many sixtieths of a second to move on by, which may well be none. */
  ticksAt(now: number): number {
    const passed = (now - this.lastFrame) / TICK_MS;
    const due = passed > MOST_TICKS * 2 ? 1 : Math.min(MOST_TICKS, this.owed + passed);
    this.lastFrame = now;
    const ticks = Math.floor(due);
    this.owed = due - ticks;
    return ticks;
  }
}
