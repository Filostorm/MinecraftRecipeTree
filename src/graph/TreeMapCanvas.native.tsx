import React, {memo, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, PixelRatio, StyleSheet, Text, View} from 'react-native';
import Svg, {Path} from 'react-native-svg';
import {useData} from '../data/DataContext';
import {theme} from '../theme';
import {lightImpactFeedback, selectionFeedback} from '../ui/haptics';
import {useRenderedScale} from '../ui/nativeUiScale';
import {useReducedMotion} from '../ui/reducedMotion';
import type {Point} from './bubbleCamera';
import {MapPicture} from './MapPicture';
import {mapTouchHandlers, type MapTouches} from './mapTouches';
import type {ItemTreeNode} from './model';
import {boxToEnter, mapPlaces, spotAt, spotNode, type MapRect, type TreeMap} from './treeMap';
import {DIVE_MS, planDive, projected, rectBetween, type MapDive} from './treeMapDive';
import {drawTreeMap, ringsAround, shadeAround} from './treeMapDrawing';
import type {TreeMapCanvasProps} from './treeMapLook';
import {useGrowingLimit} from './useGrowingLimit';

/** A fingertip hides this much of the map, so anything smaller cannot be picked with one. */
const REACH = 22;
/** How far the fingers spread before the map goes one step in or out. */
const PINCH_STEP = 1.3;
/** Among this many tiles or fewer, a ring is enough to find one. */
const FEW_TILES = 40;
/** The smallest pictures are no more than specks, and each of them costs the phone a view. */
const MOST_PICTURES = 900;

interface Shown {
  map: TreeMap;
  /** The way here from another map, which is still on screen meanwhile. */
  arrival: {from: TreeMap; dive: MapDive; progress: Animated.Value} | null;
}

/** The map for the app. The list holds the same items for whoever cannot see it. */
export function TreeMapCanvas(props: TreeMapCanvasProps) {
  const {map, label, lookOf, placesOf, chosen} = props;
  const pixelRatio = PixelRatio.get() * useRenderedScale();
  const isStill = useReducedMotion();
  const {reportItemIconFailure} = useData();
  const [shown, setShown] = useState<Shown>({map, arrival: null});
  // The map only ever changes together with the way it comes in.
  if (shown.map !== map) setShown({map, arrival: isStill ? null : arrivalAt(map, shown.map)});
  const {arrival} = shown;
  const latest = useRef({...props, isMoving: false});
  latest.current = {...props, isMoving: arrival !== null};

  useEffect(() => {
    if (!arrival) return undefined;
    const motion = Animated.timing(arrival.progress, {
      toValue: 1,
      duration: DIVE_MS,
      easing: Easing.inOut(Easing.cubic),
      useNativeDriver: true,
    });
    motion.start(({finished}) => {
      if (finished) setShown(now => (now.arrival === arrival ? {...now, arrival: null} : now));
    });
    return () => motion.stop();
  }, [arrival]);

  const handlers = useMemo(() => {
    const find = ({x, y}: Point): ItemTreeNode | null => {
      const spot = spotAt(latest.current.map, x, y, REACH);
      return spot && spotNode(latest.current.map, spot);
    };
    /** How far the fingers have spread since the last step. Null once they have made one. */
    let spread: number | null = 1;
    const touches: MapTouches = {
      tap: point => {
        const {chosen: current, isMoving, onChoose, onLookCloser} = latest.current;
        if (isMoving) return;
        const node = find(point);
        if (node) selectionFeedback();
        if (node && node.id === current?.id) onLookCloser(node);
        else onChoose(node);
      },
      hold: (point, page) => {
        const node = latest.current.isMoving ? null : find(point);
        if (!node) return;
        lightImpactFeedback();
        latest.current.onMenu(node, page);
      },
      pinch: (factor, middle) => {
        if (spread === null) return;
        spread *= factor;
        const {map: current, onEnter, onLeave} = latest.current;
        if (spread > PINCH_STEP) {
          const spot = spotAt(current, middle.x, middle.y);
          const box = spot ? boxToEnter(current, spot) : -1;
          if (box >= 0) onEnter(current.boxes[box].trunk[0]);
        } else if (spread < 1 / PINCH_STEP) onLeave();
        else return;
        spread = null;
      },
      grab: isGrabbed => {
        spread = 1;
        latest.current.onGrab?.(isGrabbed);
      },
    };
    return mapTouchHandlers(() => touches);
  }, []);

  const layer = (which: TreeMap) => {
    const isInner = arrival?.dive.inner === which;
    return (
      <Animated.View
        key={which.trunk[0].id}
        style={[
          styles.layer,
          {width: which.width, height: which.height},
          arrival && motionOf(arrival.dive, arrival.progress, isInner),
        ]}>
        <MapLayer
          map={which}
          lookOf={lookOf}
          pixelRatio={pixelRatio}
          onPictureFailure={reportItemIconFailure}
        />
      </Animated.View>
    );
  };
  return (
    <View
      {...handlers}
      pointerEvents="box-only"
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      testID="tree-map"
      style={styles.host}>
      {arrival ? [layer(arrival.dive.outer), layer(arrival.dive.inner)] : layer(shown.map)}
      {!arrival && chosen && <Marks map={map} chosen={chosen} placesOf={placesOf} />}
    </View>
  );
}

function arrivalAt(map: TreeMap, from: TreeMap): Shown['arrival'] {
  const isSamePlace = map.trunk[0].id === from.trunk[0].id;
  const isSameSize = map.width === from.width && map.height === from.height;
  const dive = !isSamePlace && isSameSize ? planDive(from, map) : null;
  return dive && {from, dive, progress: new Animated.Value(0)};
}

const STEPS = Array.from({length: 9}, (_, index) => index / 8);

/** Both maps move as one, the inner of them over the part of the outer that it shows. */
function motionOf(
  {outer: {width, height}, entered, inward}: MapDive,
  progress: Animated.Value,
  isInner: boolean,
) {
  const whole = {x: 0, y: 0, w: width, h: height};
  const rects = STEPS.map(step => {
    const seen = rectBetween(whole, entered, inward ? step : 1 - step);
    return projected(isInner ? entered : whole, seen, whole);
  });
  // How large the maps are does not change evenly along the way, so there are points in between.
  const along = (valueOf: (rect: MapRect) => number) =>
    progress.interpolate({inputRange: STEPS, outputRange: rects.map(valueOf)});
  const fade = {inputRange: [0, 0.6, 1], outputRange: inward ? [0, 1, 1] : [1, 0.6, 0]};
  return {
    transform: [
      {translateX: along(({x}) => x)},
      {translateY: along(({y}) => y)},
      {scaleX: along(({w}) => w / width)},
      {scaleY: along(({h}) => h / height)},
    ],
    ...(isInner && {opacity: progress.interpolate(fade)}),
  };
}

interface MapLayerProps extends Pick<TreeMapCanvasProps, 'map' | 'lookOf'> {
  pixelRatio: number;
  onPictureFailure: ReturnType<typeof useData>['reportItemIconFailure'];
}

const HEADER_INKS = {name: theme.text, value: theme.textDim};

const MapLayer = memo(function MapLayer({map, lookOf, pixelRatio, onPictureFailure}: MapLayerProps) {
  const {boxes, tiles, pictures, texts} = useMemo(
    () => drawTreeMap(map, lookOf, pixelRatio, HEADER_INKS),
    [lookOf, map, pixelRatio],
  );
  const limit = useGrowingLimit(Math.min(MOST_PICTURES, pictures.length));
  return (
    <>
      <Svg width={map.width} height={map.height}>
        {boxes.map(({path, isNamed}, index) => (
          <Path
            key={index}
            d={path}
            fill={isNamed ? theme.panel : theme.panelAlt}
            stroke={isNamed ? theme.border : undefined}
            strokeWidth={1}
          />
        ))}
        {tiles.map(({path, fill}) => (
          <Path key={fill} d={path} fill={fill} />
        ))}
      </Svg>
      {pictures.slice(0, Math.min(limit, MOST_PICTURES)).map(picture => (
        <MapPicture
          key={picture.id}
          look={picture.look}
          at={picture}
          onFailure={onPictureFailure}
        />
      ))}
      {texts.map(({id, text, color, isBold, x, y, w, h, size, align}) => (
        <Text
          key={id}
          allowFontScaling={false}
          numberOfLines={1}
          style={{
            position: 'absolute',
            // A number is measured by its number of characters, and must never be cut short.
            left: isBold ? x - (align === 'right' ? size : size / 2) : x,
            top: y,
            width: isBold ? w + size : w,
            fontSize: size,
            lineHeight: h,
            textAlign: align,
            fontWeight: isBold ? '700' : '500',
            color,
          }}>
          {text}
        </Text>
      ))}
    </>
  );
});

/** Brings out every place of the chosen item. */
function Marks({
  map,
  chosen,
  placesOf,
}: Pick<TreeMapCanvasProps, 'map' | 'placesOf'> & {chosen: ItemTreeNode}) {
  const places = useMemo(() => mapPlaces(map), [map]);
  const rects = placesOf(chosen).flatMap(({id}) => places.get(id) ?? []);
  const picked = places.get(chosen.id);
  return (
    <Svg width={map.width} height={map.height} style={styles.layer}>
      {rects.length > 0 && map.tiles.length > FEW_TILES && (
        <Path
          d={shadeAround(map, rects)}
          fill={theme.bg}
          fillOpacity={0.66}
          fillRule="evenodd"
        />
      )}
      <Path d={ringsAround(rects, 1)} fill="none" stroke={theme.text} strokeWidth={1} />
      {picked && (
        <Path d={ringsAround([picked], 2.5)} fill="none" stroke={theme.text} strokeWidth={2.5} />
      )}
    </Svg>
  );
}

const styles = StyleSheet.create({
  host: {flex: 1, overflow: 'hidden'},
  layer: {
    position: 'absolute',
    left: 0,
    top: 0,
    transformOrigin: 'left top',
  },
});
