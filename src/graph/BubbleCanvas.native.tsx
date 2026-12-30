import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Animated, Easing, PixelRatio, StyleSheet, View} from 'react-native';
import {useData} from '../data/DataContext';
import {theme} from '../theme';
import {flatScale} from '../ui/flatScale';
import {lightImpactFeedback, selectionFeedback} from '../ui/haptics';
import {useRenderedScale} from '../ui/nativeUiScale';
import {useReducedMotion} from '../ui/reducedMotion';
import {bubbleAt, RovingCamera, toScreen, type Camera, type Point} from './bubbleCamera';
import {BubbleDisc} from './BubbleDisc';
import type {BubbleLink, BubbleMap} from './bubbleMap';
import {enlarged, isOutOfDate, sceneOf, type BubbleScene, type DrawnBubble} from './bubbleScene';
import {
  broughtOut,
  circleOf,
  companyOf,
  FEW_BUBBLES,
  grownBubbles,
  lineBetween,
  linksOf,
  strengthOfOthers,
  TickClock,
  tiesOf,
  type Circle,
} from './bubbleStage';
import {GraphControlButton} from './GraphControlButton';
import {mapTouchHandlers, type MapTouches} from './mapTouches';
import type {IndexedItem} from './treeMapIndex';
import type {BubbleCanvasProps} from './treeMapLook';
import {useGrowingLimit} from './useGrowingLimit';

const REACH = 20;
const MOTION_MS = 750;
/** Fingers that pause for less than this are not done yet. */
const REST_MS = 140;

/** What is on screen, and how it got there. */
interface Shown {
  map: BubbleMap;
  scene: BubbleScene;
  leaving: DrawnBubble[];
  grown: ReadonlySet<string>;
  /** Runs from 0 to 1 while the bubbles go to their places; null when they are there already. */
  progress: Animated.Value | null;
}

/** The bubbles as views, for the app. The list holds the same items for whoever cannot see them. */
export function BubbleCanvas(props: BubbleCanvasProps) {
  const {map, field, room, label, lookOf, chosen, clearHeight} = props;
  const pixelRatio = PixelRatio.get() * useRenderedScale();
  const isStill = useReducedMotion();
  const {reportItemIconFailure} = useData();
  const [shown, setShown] = useState<Shown | null>(null);
  const [isFollowing, setIsFollowing] = useState(true);
  const latest = useRef({...props, pixelRatio, isStill, shown});
  latest.current = {...props, pixelRatio, isStill, shown};
  /** The bubble that was tapped. It is as large as it was, so it needs no enlarging. */
  const tapped = useRef<string | null>(null);

  const camera = useMemo(() => new RovingCamera(() => field.bubbles), [field]);
  const view = useCameraView();
  /** The bubbles take their places first, and only then does anything get laid out anew. */
  const movesUntil = useRef(0);

  const layOut = useCallback(() => {
    const {shown: current, map: {bubbles}, ...now} = latest.current;
    if (!current) return;
    const items = new Map(bubbles.map(({id, item}) => [id, item]));
    const scene = sceneOf({
      ...now,
      placed: field.bubbles,
      lookOf: id => now.lookOf(items.get(id)!),
      camera: camera.view,
      startOf: () => null,
      previous: current.scene,
    });
    setShown({...current, scene, leaving: [], grown: new Set(), progress: null});
  }, [camera, field]);

  const clock = useMemo(() => new TickClock(), []);
  const frame = useRef(0);
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const run = useCallback(() => {
    clearTimeout(rest.current);
    if (frame.current !== 0) return;
    const next = (now: number) => {
      frame.current = 0;
      const ticks = clock.ticksAt(now);
      let isMoving = ticks === 0;
      for (let tick = 0; tick < ticks; tick += 1) isMoving = camera.tick();
      view.show(camera.view);
      const scene = latest.current.shown?.scene;
      const isBusy = Date.now() < movesUntil.current;
      if (scene && !isBusy) {
        // In another size it only has to be drawn sharply again, which can wait.
        const isEnlarged = Math.abs(camera.view.zoom / scene.camera.zoom - 1) > 0.01;
        if (isOutOfDate(scene, camera.view, latest.current.room)) layOut();
        else if (!isMoving && isEnlarged) rest.current = setTimeout(layOut, REST_MS);
      }
      if (isMoving || isBusy) run();
    };
    frame.current = requestAnimationFrame(next);
  }, [camera, clock, layOut, view]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      clearTimeout(rest.current);
    },
    [],
  );
  useEffect(() => {
    camera.onFollowChange = setIsFollowing;
    setIsFollowing(true);
  }, [camera]);

  useEffect(() => {
    const {shown: current, isStill: staysStill, pixelRatio: ratio} = latest.current;
    const before = new Map(field.bubbles.map(({id, x, y, radius}) => [id, {x, y, radius}]));
    const previous = current && before.size > 0 ? current : null;
    camera.room = room;
    field.show(map.bubbles, room, tiesOf(map));
    field.settle();
    if (!previous || staysStill) camera.arrive();

    const bubbles = new Map(map.bubbles.map(bubble => [bubble.id, bubble]));
    const comeFrom = (id: string) => {
      const from = bubbles.get(id)?.from;
      const origin = (from === undefined ? undefined : before.get(from)) ?? field.find(id)!;
      return {x: origin.x, y: origin.y, radius: 0};
    };
    const scene = sceneOf({
      placed: field.bubbles,
      lookOf: id => lookOf(bubbles.get(id)!.item),
      camera: camera.aim,
      room,
      pixelRatio: ratio,
      startOf: id => (previous && !staysStill ? before.get(id) ?? comeFrom(id) : null),
      previous: previous?.scene ?? null,
    });
    const leaving = (staysStill ? [] : previous?.scene.bubbles ?? [])
      .filter(({id}) => !bubbles.has(id) && before.has(id))
      .map(bubble => ({
        ...bubble,
        start: null,
        circle: {
          ...toScreen(before.get(bubble.id)!, camera.aim, room),
          radius: bubble.circle.radius,
        },
      }));
    const moves = leaving.length > 0 || scene.bubbles.some(({start}) => start !== null);
    if (moves) movesUntil.current = Date.now() + MOTION_MS;
    setShown({
      map,
      scene,
      leaving,
      grown: new Set(previous && moves ? grownBubbles(previous.map, map) : []),
      progress: moves ? new Animated.Value(0) : null,
    });
    run();
  }, [camera, field, lookOf, map, room, run]);

  const progress = shown?.progress;
  useEffect(() => {
    if (!progress) return undefined;
    const motion = Animated.timing(progress, {
      toValue: 1,
      duration: MOTION_MS,
      easing: Easing.bezier(0.3, 0.8, 0.25, 1),
      useNativeDriver: true,
    });
    motion.start();
    return () => motion.stop();
  }, [progress]);

  const chosenId = chosen?.id ?? null;
  useEffect(() => {
    if (chosenId === null) {
      camera.release();
    } else {
      const wasTapped = chosenId === tapped.current;
      if (!wasTapped) tapped.current = null;
      const bubble = field.find(chosenId);
      if (bubble) camera.reveal(bubble, clearHeight, wasTapped ? 0 : undefined);
    }
    if (latest.current.isStill) camera.arrive();
    run();
  }, [camera, chosenId, clearHeight, field, run]);

  const handlers = useMemo(() => {
    const find = (point: Point): IndexedItem | null => {
      const {map: current, chosen: picked, room: size} = latest.current;
      const itemOf = (id?: string) => current.bubbles.find(bubble => bubble.id === id)?.item ?? null;
      if (picked && current.bubbles.length > FEW_BUBBLES) {
        for (const id of companyOf(current.links, picked.id)) {
          const placed = field.find(id);
          const circle = placed && broughtOut(circleOf(placed, camera.view, size));
          if (circle && Math.hypot(point.x - circle.x, point.y - circle.y) <= circle.radius) {
            return itemOf(id);
          }
        }
      }
      return itemOf(bubbleAt(field.bubbles, point, camera.view, size, REACH)?.id);
    };
    const touches: MapTouches = {
      tap: point => {
        const item = find(point);
        if (item) selectionFeedback();
        tapped.current = item?.id ?? null;
        latest.current.onChoose(item);
      },
      hold: (point, page) => {
        const item = find(point);
        if (!item) return;
        lightImpactFeedback();
        latest.current.onMenu(item, page);
      },
      pinch: (factor, middle) => {
        camera.zoomBy(factor, middle);
        run();
      },
      drag: {
        move: by => {
          camera.panBy(by);
          run();
        },
        release: speed => {
          if (latest.current.isStill) return;
          camera.glide(speed);
          run();
        },
      },
      grab: isGrabbed => latest.current.onGrab?.(isGrabbed),
    };
    return mapTouchHandlers(() => touches);
  }, [camera, field, run]);

  return (
    <View style={styles.host}>
      <View
        {...handlers}
        pointerEvents="box-only"
        accessible
        accessibilityRole="image"
        accessibilityLabel={label}
        testID="bubble-map"
        style={StyleSheet.absoluteFill}>
        <Animated.View style={[StyleSheet.absoluteFill, {transform: view.transform}]}>
          {shown && (
            <Stage
              shown={shown}
              chosenId={chosenId}
              room={room}
              pixelRatio={pixelRatio}
              onPictureFailure={reportItemIconFailure}
            />
          )}
        </Animated.View>
      </View>
      {!isFollowing && (
        <View style={styles.fit}>
          <GraphControlButton
            label="Fit"
            accessibilityLabel="Show all bubbles"
            metricsId="graph.map.fit"
            onPress={() => {
              camera.fit();
              if (isStill) camera.arrive();
              run();
            }}
          />
        </View>
      )}
    </View>
  );
}

/** Moves whatever was laid out in the units of the map to where the camera sees it. */
function useCameraView() {
  return useMemo(() => {
    const x = new Animated.Value(0);
    const y = new Animated.Value(0);
    const zoom = new Animated.Value(1);
    return {
      transform: [{translateX: x}, {translateY: y}, ...flatScale(zoom)],
      show: (camera: Camera) => {
        x.setValue(-camera.x * camera.zoom);
        y.setValue(-camera.y * camera.zoom);
        zoom.setValue(camera.zoom);
      },
    };
  }, []);
}

interface StageProps {
  shown: Shown;
  chosenId: string | null;
  room: {width: number; height: number};
  pixelRatio: number;
  onPictureFailure: ReturnType<typeof useData>['reportItemIconFailure'];
}

/** Everything the camera looks at. */
const Stage = React.memo(function Stage({
  shown: {map, scene, leaving, grown, progress},
  chosenId,
  room,
  pixelRatio,
  onPictureFailure,
}: StageProps) {
  const {x, y, zoom} = scene.camera;
  const count = map.bubbles.length;
  const isFew = count <= FEW_BUBBLES;
  const limit = useGrowingLimit(scene.bubbles.length);
  const company = useMemo(() => companyOf(map.links, chosenId), [chosenId, map]);
  const lifted = useMemo(
    () =>
      chosenId === null
        ? []
        : scene.bubbles
            .filter(({id}) => company.has(id))
            .map(bubble => (isFew ? bubble : enlarged(bubble, pixelRatio))),
    [chosenId, company, isFew, pixelRatio, scene],
  );
  const circles = useMemo(
    () => new Map(scene.bubbles.map(({id, circle}) => [id, circle])),
    [scene],
  );
  const disc = (bubble: DrawnBubble, isOnTop: boolean) => (
    <BubbleDisc
      key={bubble.id}
      bubble={bubble}
      isGoal={bubble.id === map.bubbles[0].id}
      isChosen={isOnTop && bubble.id === chosenId}
      hasGrown={grown.has(bubble.id)}
      progress={bubble.start || grown.has(bubble.id) ? progress : null}
      onPictureFailure={onPictureFailure}
    />
  );
  return (
    <View
      style={[
        StyleSheet.absoluteFill,
        // The opposite of the camera it was laid out for, so that this one shows it as it is.
        {transform: [{translateX: x}, {translateY: y}, ...flatScale(1 / zoom)]},
      ]}>
      <View
        style={[
          {width: room.width, height: room.height},
          chosenId !== null && {opacity: strengthOfOthers(count)},
        ]}>
        {isFew && (
          <Lines links={map.links} circles={circles} color={theme.border} progress={progress} />
        )}
        {leaving.map(bubble => (
          <BubbleDisc
            key={bubble.id}
            bubble={bubble}
            isGoal={false}
            isChosen={false}
            isLeaving
            progress={progress}
            onPictureFailure={onPictureFailure}
          />
        ))}
        {scene.bubbles.slice(0, limit).map(bubble => disc(bubble, false))}
      </View>
      <View style={styles.above}>
        <Lines
          links={linksOf(map.links, chosenId)}
          circles={circles}
          color={`${theme.text}a6`}
          progress={progress}
        />
        {lifted.map(bubble => disc(bubble, true))}
      </View>
    </View>
  );
});

/** The lines between bubbles. While those move, the lines are away. */
const Lines = React.memo(function Lines({
  links,
  circles,
  color,
  progress,
}: {
  links: readonly BubbleLink[];
  circles: ReadonlyMap<string, Circle>;
  color: string;
  progress: Animated.Value | null;
}) {
  return (
    <Animated.View
      style={[
        StyleSheet.absoluteFill,
        progress && {
          opacity: progress.interpolate({inputRange: [0, 0.7, 1], outputRange: [0, 0, 1]}),
        },
      ]}>
      {links.map(({into, from}) => {
        const [one, other] = [circles.get(into), circles.get(from)];
        const line = one && other && lineBetween(one, other);
        if (!line) return null;
        const [start, end] = line;
        const length = Math.hypot(end.x - start.x, end.y - start.y);
        const angle = Math.atan2(end.y - start.y, end.x - start.x);
        return (
          <View
            key={`${into}\n${from}`}
            style={[
              styles.line,
              {
                left: (start.x + end.x - length) / 2,
                top: (start.y + end.y) / 2 - 0.75,
                width: length,
                backgroundColor: color,
                transform: [{rotate: `${angle}rad`}],
              },
            ]}
          />
        );
      })}
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  host: {flex: 1, overflow: 'hidden'},
  above: StyleSheet.absoluteFill,
  line: {position: 'absolute', height: 1.5},
  fit: {position: 'absolute', right: 0, bottom: 0, zIndex: 1},
});
