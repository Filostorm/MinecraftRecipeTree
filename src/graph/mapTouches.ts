import type {GestureResponderEvent, GestureResponderHandlers} from 'react-native';
import type {Point} from './bubbleCamera.ts';
import {graphPinchZoomFactor} from './panGesture.ts';

/** What fingers on a map mean to it. All points are in the units the map is laid out in. */
export interface MapTouches {
  tap(point: Point): void;
  hold(point: Point, page: {pageX: number; pageY: number}): void;
  /** Two fingers move apart or together around a point. */
  pinch(factor: number, middle: Point): void;
  /** The map goes along with the finger. Without it, one finger is left to whatever is around. */
  drag?: {
    move(by: Point): void;
    /** Let go in motion, this fast in units per millisecond. */
    release(speed: Point): void;
  };
  /** The map is being moved, so nothing around it should take that for a swipe. */
  grab(isGrabbed: boolean): void;
}

const HOLD_MS = 450;
/** How far a finger may stray and still tap. */
const SLIP = 9;
/** The last moments of a drag say how fast it was let go. */
const SPEED_OVER_MS = 90;

const middleOf = (points: readonly Point[]): Point => ({
  x: points.reduce((sum, {x}) => sum + x, 0) / points.length,
  y: points.reduce((sum, {y}) => sum + y, 0) / points.length,
});
const spreadOf = ([one, other]: readonly Point[]) => Math.hypot(one.x - other.x, one.y - other.y);

/** Touch handling for a map in the app, to spread on a view that takes all touches itself. */
export function mapTouchHandlers(
  touches: () => MapTouches,
  now: () => number = Date.now,
): GestureResponderHandlers {
  let held: Point[] = [];
  let pressedAt: Point = {x: 0, y: 0};
  /** The press has become a drag, a pinch or a hold, and no longer counts as a tap. */
  let isSpent = false;
  let isGrabbed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let trace: {at: number; by: Point}[] = [];

  const pointsOf = ({nativeEvent}: GestureResponderEvent): Point[] =>
    nativeEvent.touches.map(({locationX, locationY}) => ({x: locationX, y: locationY}));
  const grab = (grabbed: boolean) => {
    if (grabbed === isGrabbed) return;
    isGrabbed = grabbed;
    touches().grab(grabbed);
  };
  const spend = () => {
    isSpent = true;
    clearTimeout(timer);
  };
  const end = () => {
    spend();
    held = [];
    trace = [];
    grab(false);
  };

  return {
    onStartShouldSetResponder: () => true,
    onMoveShouldSetResponder: () => true,
    onResponderTerminationRequest: () => !isGrabbed,
    onResponderGrant: event => {
      held = pointsOf(event);
      if (held.length === 0) return;
      pressedAt = held[0];
      isSpent = false;
      trace = [];
      const {pageX, pageY} = event.nativeEvent;
      // A pager around the map would take the drag before it has gone far enough to be one.
      if (touches().drag) grab(true);
      clearTimeout(timer);
      timer = setTimeout(() => {
        spend();
        touches().hold(pressedAt, {pageX, pageY});
      }, HOLD_MS);
    },
    onResponderMove: event => {
      const points = pointsOf(event);
      const before = held;
      held = points;
      // One finger more or less moves the middle, but not the map.
      if (points.length !== before.length || points.length === 0) {
        if (points.length > 1) {
          spend();
          grab(true);
        }
        trace = [];
        return;
      }
      const {drag, pinch} = touches();
      const [from, to] = [middleOf(before), middleOf(points)];
      if (!isSpent) {
        if (Math.hypot(to.x - pressedAt.x, to.y - pressedAt.y) <= SLIP) return;
        // From here on, so that the map does not jump by what it took to tell a drag from a tap.
        spend();
        return;
      }
      const by = {x: to.x - from.x, y: to.y - from.y};
      drag?.move(by);
      trace.push({at: now(), by});
      if (points.length !== 2) return;
      const [spread, earlier] = [spreadOf(points), spreadOf(before)];
      if (spread > 0 && earlier > 0) pinch(graphPinchZoomFactor(spread, earlier), to);
    },
    onResponderRelease: event => {
      const {drag, tap} = touches();
      if (!isSpent) {
        const {locationX: x, locationY: y} = event.nativeEvent;
        end();
        tap({x, y});
        return;
      }
      const letGo = now();
      const last = trace.filter(({at}) => letGo - at < SPEED_OVER_MS);
      end();
      if (!drag || last.length < 2) return;
      const time = Math.max(1, letGo - last[0].at);
      const sum = last.slice(1).reduce(
        (total, {by}) => ({x: total.x + by.x, y: total.y + by.y}),
        {x: 0, y: 0},
      );
      drag.release({x: sum.x / time, y: sum.y / time});
    },
    onResponderTerminate: end,
  };
}
