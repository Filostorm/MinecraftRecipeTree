import React, {useContext, useEffect, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {InterfaceScaleContext} from '../ui/nativeUiScale';
import {useReducedMotion} from '../ui/reducedMotion';
import {BubbleSurface} from './bubbleSurface';
import {GraphControlButton} from './GraphControlButton';
import {MapNoteCard} from './MapNoteCard';
import {graphPinchZoomFactor, graphViewportPointFromClient, graphWheelZoomFactor} from './panGesture';
import type {IndexedItem} from './treeMapIndex';
import type {BubbleCanvasProps} from './treeMapLook';
import {useCanvasIcons} from './useCanvasIcons';

const TOUCH_REACH = 20;
const MOUSE_REACH = 3;
const LONG_PRESS_MS = 450;
/** How far a press may stray and still be a tap. */
const MOUSE_SLIP = 4;
const TOUCH_SLIP = 9;
/** The note goes beside a bubble, but to the pointer when it is zoomed in on a larger one. */
const LARGEST_TO_GO_BESIDE = 130;

interface Point {
  x: number;
  y: number;
}

const distanceOf = ([one, other]: Point[]) => Math.hypot(one.x - other.x, one.y - other.y);
const middleOf = (points: readonly Point[]): Point => ({
  x: points.reduce((sum, {x}) => sum + x, 0) / points.length,
  y: points.reduce((sum, {y}) => sum + y, 0) / points.length,
});

/** The bubbles as a canvas. The list beside it holds the same items for whoever cannot use one. */
export function BubbleCanvas(props: BubbleCanvasProps) {
  const {map, field, room, label, lookOf, noteOf, chosen, clearHeight} = props;
  const icons = useCanvasIcons();
  const isStill = useReducedMotion();
  const scale = useContext(InterfaceScaleContext);
  const hostRef = useRef<View>(null);
  const surfaceRef = useRef<BubbleSurface | null>(null);
  const [pointed, setPointed] = useState<(Point & {item: IndexedItem}) | null>(null);
  const [isFollowing, setIsFollowing] = useState(true);
  const latest = useRef(props);
  latest.current = props;
  /** The bubble that was tapped. It is as large as it was, so it needs no enlarging. */
  const tapped = useRef<string | null>(null);

  useEffect(() => {
    const host = hostRef.current as unknown as HTMLElement;
    const surface = new BubbleSurface(host, icons, field, isStill);
    surface.camera.onFollowChange = setIsFollowing;
    surfaceRef.current = surface;
    setIsFollowing(true);

    const at = (event: {clientX: number; clientY: number}): Point =>
      graphViewportPointFromClient(
        event.clientX,
        event.clientY,
        host.getBoundingClientRect(),
        latest.current.room,
      );
    const reachOf = (type: string) => (type === 'mouse' ? MOUSE_REACH : TOUCH_REACH);

    let pointerType = 'mouse';
    let pressTimer = 0;
    /** Every finger on the map, or the mouse while its button is down. */
    const held = new Map<number, Point>();
    let pressedAt: Point = {x: 0, y: 0};
    /** The press has become a drag, a pinch or a long press, and no longer counts as a tap. */
    let spent = false;

    const pointerDown = (event: PointerEvent) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      pointerType = event.pointerType;
      held.set(event.pointerId, at(event));
      window.clearTimeout(pressTimer);
      if (held.size === 2) {
        spent = true;
        latest.current.onGrab?.(true);
        return;
      }
      if (held.size > 1) return;
      spent = false;
      pressedAt = at(event);
      if (pointerType === 'mouse') return;
      setPointed(null);
      pressTimer = window.setTimeout(() => {
        const item = surface.find(pressedAt, TOUCH_REACH);
        spent = true;
        if (item) latest.current.onMenu(item, event);
      }, LONG_PRESS_MS);
    };
    const pointerMove = (event: PointerEvent) => {
      const point = at(event);
      const before = [...held.values()];
      if (!held.has(event.pointerId)) {
        if (event.pointerType !== 'mouse') return;
        const item = surface.find(point, MOUSE_REACH);
        setPointed(item && {item, ...point});
        host.style.cursor = item ? 'pointer' : 'grab';
        return;
      }
      if (!spent) {
        const slip = pointerType === 'mouse' ? MOUSE_SLIP : TOUCH_SLIP;
        if (Math.hypot(point.x - pressedAt.x, point.y - pressedAt.y) <= slip) return;
        spent = true;
        window.clearTimeout(pressTimer);
        // From here on, so that the map does not jump by what it took to tell a drag from a tap.
        held.set(event.pointerId, point);
        host.setPointerCapture(event.pointerId);
        host.style.cursor = 'grabbing';
        setPointed(null);
        return;
      }
      held.set(event.pointerId, point);
      const after = [...held.values()];
      const [from, to] = [middleOf(before), middleOf(after)];
      surface.panBy({x: to.x - from.x, y: to.y - from.y});
      if (after.length !== 2) return;
      const [spread, earlier] = [distanceOf(after), distanceOf(before)];
      if (spread > 0 && earlier > 0) surface.zoomBy(graphPinchZoomFactor(spread, earlier), to);
    };
    const pointerEnd = (event: PointerEvent) => {
      window.clearTimeout(pressTimer);
      if (!held.delete(event.pointerId)) return;
      if (held.size === 1) latest.current.onGrab?.(false);
      if (held.size > 0) return;
      host.style.cursor = 'grab';
      if (spent || event.type === 'pointercancel') return;
      const point = at(event);
      const item = surface.find(point, reachOf(pointerType));
      tapped.current = item?.id ?? null;
      latest.current.onChoose(item);
    };
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const item = pointerType === 'mouse' ? surface.find(at(event), MOUSE_REACH) : null;
      if (item) latest.current.onMenu(item, event);
    };
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      // A pinch on a trackpad arrives as a wheel with the control key held, in far smaller steps.
      const turned = event.deltaY * (event.ctrlKey ? 6 : 1);
      surface.zoomBy(graphWheelZoomFactor(turned, event.deltaMode), at(event));
      setPointed(null);
    };
    const leave = () => setPointed(null);
    const prevent = (event: Event) => event.preventDefault();

    host.addEventListener('pointerdown', pointerDown);
    host.addEventListener('pointermove', pointerMove);
    host.addEventListener('pointerup', pointerEnd);
    host.addEventListener('pointercancel', pointerEnd);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('contextmenu', contextMenu);
    host.addEventListener('wheel', wheel, {passive: false});
    // Safari zooms the whole page with two fingers unless told not to.
    host.addEventListener('gesturestart', prevent, {passive: false});
    return () => {
      window.clearTimeout(pressTimer);
      host.removeEventListener('pointerdown', pointerDown);
      host.removeEventListener('pointermove', pointerMove);
      host.removeEventListener('pointerup', pointerEnd);
      host.removeEventListener('pointercancel', pointerEnd);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('contextmenu', contextMenu);
      host.removeEventListener('wheel', wheel);
      host.removeEventListener('gesturestart', prevent);
      surfaceRef.current = null;
      surface.destroy();
    };
  }, [field, icons, isStill]);

  useEffect(() => {
    setPointed(null);
    surfaceRef.current?.show({map, lookOf, room, scale});
  }, [field, icons, lookOf, map, room, scale]);

  const chosenId = chosen?.id ?? null;
  const pointedId = pointed?.item.id ?? null;
  useEffect(() => {
    surfaceRef.current?.setHighlight(chosenId, pointedId);
  }, [chosenId, field, icons, map, pointedId]);
  useEffect(() => {
    if (chosenId === null) {
      surfaceRef.current?.release();
      return;
    }
    const wasTapped = chosenId === tapped.current;
    if (!wasTapped) tapped.current = null;
    surfaceRef.current?.reveal(chosenId, clearHeight, wasTapped ? 0 : undefined);
  }, [chosenId, clearHeight]);

  const circle = pointed && surfaceRef.current?.locate(pointed.item.id);
  const besideIt = circle && circle.radius <= LARGEST_TO_GO_BESIDE ? circle : null;
  return (
    <View
      ref={hostRef}
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="bubble-map"
      style={styles.host}>
      {pointed && (
        <MapNoteCard
          note={noteOf(pointed.item)}
          at={besideIt ?? pointed}
          radius={besideIt?.radius}
          room={room}
        />
      )}
      {!isFollowing && (
        <View style={styles.fit} {...({onPointerDown: stop, onPointerUp: stop} as object)}>
          <GraphControlButton
            label="Fit"
            accessibilityLabel="Show all bubbles"
            metricsId="graph.map.fit"
            onPress={() => surfaceRef.current?.fit()}
          />
        </View>
      )}
    </View>
  );
}

/** What happens on a button over the map is not for the map. */
const stop = (event: {stopPropagation(): void}) => event.stopPropagation();

const styles = StyleSheet.create({
  host: {
    flex: 1,
    overflow: 'hidden',
    // The canvas writes in the font of the element it is in.
    ...({
      cursor: 'grab',
      touchAction: 'none',
      overscrollBehavior: 'contain',
      userSelect: 'none',
      fontFamily: 'System',
    } as object),
  },
  fit: {position: 'absolute', right: 0, bottom: 0, zIndex: 1},
});
