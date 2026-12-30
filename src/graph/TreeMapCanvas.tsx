import React, {useContext, useEffect, useMemo, useRef, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {InterfaceScaleContext} from '../ui/nativeUiScale';
import {useReducedMotion} from '../ui/reducedMotion';
import {MapNoteCard} from './MapNoteCard';
import type {ItemTreeNode} from './model';
import {boxToEnter, mapPlaces, spotAt, spotNode, type MapSpot} from './treeMap';
import type {TreeMapCanvasProps} from './treeMapLook';
import {TreeMapSurface} from './treeMapSurface';
import {useCanvasIcons} from './useCanvasIcons';

/** A fingertip hides this much of the map, so anything smaller cannot be picked with one. */
const TOUCH_REACH = 22;
const MOUSE_REACH = 3;
const LONG_PRESS_MS = 450;
/** How far the wheel turns, or the fingers spread, before the map goes one step in or out. */
const WHEEL_STEP = 70;
const PINCH_STEP = 1.3;
/** A trackpad keeps scrolling by itself for a while; only a pause counts as a new turn. */
const WHEEL_PAUSE_MS = 140;
/** Among this many tiles or fewer, a ring is enough to find one. */
const FEW_TILES = 40;

interface Pointed {
  node: ItemTreeNode;
  x: number;
  y: number;
}

const middleOf = (points: readonly {x: number; y: number}[]) => ({
  x: (points[0].x + points[1].x) / 2,
  y: (points[0].y + points[1].y) / 2,
});
const distanceOf = (points: readonly {x: number; y: number}[]) =>
  Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);

/** The map as a canvas. The list beside it holds the same items for whoever cannot use one. */
export function TreeMapCanvas(props: TreeMapCanvasProps) {
  const {map, label, lookOf, noteOf, placesOf, chosen} = props;
  const icons = useCanvasIcons();
  const isStill = useReducedMotion();
  const scale = useContext(InterfaceScaleContext);
  const hostRef = useRef<View>(null);
  const surfaceRef = useRef<TreeMapSurface | null>(null);
  const [pointed, setPointed] = useState<Pointed | null>(null);
  const places = useMemo(() => mapPlaces(map), [map]);
  const latest = useRef({...props, places});
  latest.current = {...props, places};

  useEffect(() => {
    const host = hostRef.current as unknown as HTMLElement;
    const surface = new TreeMapSurface(host, icons);
    surfaceRef.current = surface;

    const at = (event: {clientX: number; clientY: number}) => {
      const {map: shown} = latest.current;
      const box = host.getBoundingClientRect();
      return {
        x: ((event.clientX - box.left) * shown.width) / box.width,
        y: ((event.clientY - box.top) * shown.height) / box.height,
      };
    };
    const reachOf = (pointerType: string) => (pointerType === 'mouse' ? MOUSE_REACH : TOUCH_REACH);
    const find = (event: PointerEvent | MouseEvent, pointerType: string): MapSpot | null => {
      const {x, y} = at(event);
      return surface.isMoving ? null : spotAt(latest.current.map, x, y, reachOf(pointerType));
    };
    const enterAt = (point: {x: number; y: number}) => {
      const {map: shown, onEnter} = latest.current;
      const spot = spotAt(shown, point.x, point.y, MOUSE_REACH);
      const box = spot ? boxToEnter(shown, spot) : -1;
      if (box >= 0) onEnter(shown.boxes[box].trunk[0]);
    };

    let pointerType = 'mouse';
    let pressTimer = 0;
    let pressed: {x: number; y: number} | null = null;
    /** Set once a press has become something else, so that letting go does not count as a click. */
    let spent = false;
    const fingers = new Map<number, {x: number; y: number}>();
    let spread = 0;

    const endPress = () => {
      window.clearTimeout(pressTimer);
      pressed = null;
    };
    const pointerDown = (event: PointerEvent) => {
      pointerType = event.pointerType;
      spent = false;
      if (pointerType === 'mouse') return;
      setPointed(null);
      fingers.set(event.pointerId, at(event));
      endPress();
      if (fingers.size === 2) {
        spread = distanceOf([...fingers.values()]);
        spent = true;
        latest.current.onGrab?.(true);
        return;
      }
      pressed = {x: event.clientX, y: event.clientY};
      pressTimer = window.setTimeout(() => {
        const spot = find(event, pointerType);
        spent = true;
        if (spot) latest.current.onMenu(spotNode(latest.current.map, spot), event);
      }, LONG_PRESS_MS);
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType === 'mouse') {
        const spot = find(event, 'mouse');
        const node = spot && spotNode(latest.current.map, spot);
        setPointed(node ? {node, ...at(event)} : null);
        host.style.cursor = node ? 'pointer' : 'default';
        return;
      }
      if (pressed && Math.hypot(event.clientX - pressed.x, event.clientY - pressed.y) > 9) {
        endPress();
      }
      if (!fingers.has(event.pointerId)) return;
      fingers.set(event.pointerId, at(event));
      if (fingers.size !== 2 || spread === 0) return;
      const points = [...fingers.values()];
      const grown = distanceOf(points) / spread;
      if (grown > PINCH_STEP) enterAt(middleOf(points));
      else if (grown < 1 / PINCH_STEP) latest.current.onLeave();
      else return;
      spread = 0;
    };
    const pointerEnd = (event: PointerEvent) => {
      if (fingers.size === 2) latest.current.onGrab?.(false);
      fingers.delete(event.pointerId);
      spread = 0;
      endPress();
    };
    const click = (event: MouseEvent) => {
      if (spent) {
        spent = false;
        return;
      }
      const {map: shown, chosen: current, onChoose, onLookCloser} = latest.current;
      const spot = find(event, pointerType);
      const node = spot && spotNode(shown, spot);
      if (node && node.id === current?.id) onLookCloser(node);
      else onChoose(node);
    };
    const contextMenu = (event: MouseEvent) => {
      event.preventDefault();
      const spot = pointerType === 'mouse' ? find(event, 'mouse') : null;
      if (spot) latest.current.onMenu(spotNode(latest.current.map, spot), event);
    };

    let turned = 0;
    let turnedAt = 0;
    let settled = true;
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const pause = event.timeStamp - turnedAt > WHEEL_PAUSE_MS;
      turnedAt = event.timeStamp;
      if (pause) {
        turned = 0;
        settled = true;
      }
      if (!settled || surface.isMoving) return;
      // A pinch on a trackpad arrives as a wheel with the control key held, in far smaller steps.
      const unit = event.deltaMode === WheelEvent.DOM_DELTA_PIXEL ? 1 : 30;
      turned += event.deltaY * unit * (event.ctrlKey ? 6 : 1);
      if (Math.abs(turned) < WHEEL_STEP) return;
      settled = false;
      if (turned < 0) enterAt(at(event));
      else latest.current.onLeave();
    };
    const leave = () => setPointed(null);

    host.addEventListener('pointerdown', pointerDown);
    host.addEventListener('pointermove', pointerMove);
    host.addEventListener('pointerup', pointerEnd);
    host.addEventListener('pointercancel', pointerEnd);
    host.addEventListener('pointerleave', leave);
    host.addEventListener('click', click);
    host.addEventListener('contextmenu', contextMenu);
    host.addEventListener('wheel', wheel, {passive: false});
    return () => {
      endPress();
      host.removeEventListener('pointerdown', pointerDown);
      host.removeEventListener('pointermove', pointerMove);
      host.removeEventListener('pointerup', pointerEnd);
      host.removeEventListener('pointercancel', pointerEnd);
      host.removeEventListener('pointerleave', leave);
      host.removeEventListener('click', click);
      host.removeEventListener('contextmenu', contextMenu);
      host.removeEventListener('wheel', wheel);
      surfaceRef.current = null;
      surface.destroy();
    };
  }, [icons]);

  const shownFocus = useRef<string | null>(null);
  useEffect(() => {
    const focus = map.trunk[0].id;
    const moved = shownFocus.current !== null && shownFocus.current !== focus;
    shownFocus.current = focus;
    setPointed(null);
    surfaceRef.current?.show({map, lookOf, scale}, moved && !isStill);
  }, [icons, isStill, lookOf, map, scale]);

  useEffect(() => {
    const rectsOf = (node: ItemTreeNode) =>
      placesOf(node).flatMap(place => places.get(place.id) ?? []);
    const chosenRects = chosen ? rectsOf(chosen) : [];
    surfaceRef.current?.setHighlight({
      chosen: chosenRects,
      shadeOthers: chosenRects.length > 0 && map.tiles.length > FEW_TILES,
      picked: chosen ? places.get(chosen.id) ?? null : null,
      pointed: pointed ? places.get(pointed.node.id) ?? null : null,
      related: pointed ? rectsOf(pointed.node) : [],
    });
  }, [chosen, icons, map, places, placesOf, pointed]);

  return (
    <View
      ref={hostRef}
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="tree-map"
      style={styles.host}>
      {pointed && <MapNoteCard note={noteOf(pointed.node)} at={pointed} room={map} />}
    </View>
  );
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
    overflow: 'hidden',
    // One finger still scrolls or swipes the page; two belong to the map. The canvas writes in the
    // font of the element it is in.
    ...({touchAction: 'pan-x pan-y', userSelect: 'none', fontFamily: 'System'} as object),
  },
});
