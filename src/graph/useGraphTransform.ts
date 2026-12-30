import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject} from 'react';
import {Animated, PixelRatio, Platform} from 'react-native';
import {flatScale} from '../ui/flatScale';
import {graphDisplayTransform, type GraphTransform} from './panGesture';
import {DENSE_GRAPH_NODE_THRESHOLD, detailTierOf} from './renderDetail';
import {stillCovers} from './treeOverview';
import {GRAPH_VIEWPORT_OVERSCAN, shouldRecomputeCulling, type GraphViewport} from './viewportCulling';

const START: GraphTransform = {x: 60, y: 60, scale: 1};
/** A finger that has not moved for this long has come to rest. */
const REST_MS = 120;

/**
 * Where the tree is and how large, and what of it is drawn.
 *
 * Pointer and touch move events arrive far faster than the screen refreshes -- a high-polling
 * mouse reports hundreds of times a second, and a finger is not much kinder -- so
 * `scheduleTransform` coalesces a gesture to one change per frame. `applyTransform` is for a tap
 * or a fit, a single change that is being waited on.
 *
 * A phone needs longer than a frame to render a large tree. There a gesture moves what is already
 * drawn, and the tree is only rendered again when that runs out or the fingers come to rest.
 */
export function useGraphTransform(
  viewportRef: RefObject<GraphViewport>,
  nodeCountRef: RefObject<number>,
) {
  const [transform, setTransform] = useState(START);
  const [cullingTransform, setCullingTransform] = useState(START);
  /** The newest transform, which gestures build on before it has been rendered. */
  const transformRef = useRef(START);
  const renderedRef = useRef(START);
  const pendingRef = useRef<GraphTransform | null>(null);
  const frameRef = useRef(0);
  const restTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const moving = useMemo(() => {
    const x = new Animated.Value(START.x);
    const y = new Animated.Value(START.y);
    const scale = new Animated.Value(START.scale);
    return {
      style: {transform: [{translateX: x}, {translateY: y}, ...flatScale(scale)]},
      show: (next: GraphTransform) => {
        const shown = graphDisplayTransform(next, PixelRatio.get());
        x.setValue(shown.x);
        y.setValue(shown.y);
        scale.setValue(shown.scale);
      },
    };
  }, []);

  /** Tells what follows the movement itself, such as the minimap, that `transformRef` changed. */
  const watchersRef = useRef(new Set<() => void>());
  const watchTransform = useCallback((watcher: () => void) => {
    watchersRef.current.add(watcher);
    return () => {
      watchersRef.current.delete(watcher);
    };
  }, []);

  const applyTransform = useCallback((next: GraphTransform) => {
    clearTimeout(restTimerRef.current);
    transformRef.current = next;
    pendingRef.current = null;
    renderedRef.current = next;
    setTransform(next);
    setCullingTransform(next);
    watchersRef.current.forEach(watcher => watcher());
  }, []);
  const scheduleTransform = useCallback(
    (next: GraphTransform) => {
      transformRef.current = next;
      pendingRef.current = next;
      if (frameRef.current !== 0) return;
      frameRef.current = requestAnimationFrame(() => {
        frameRef.current = 0;
        const pending = pendingRef.current;
        pendingRef.current = null;
        if (!pending) return;
        watchersRef.current.forEach(watcher => watcher());
        if (Platform.OS !== 'web' && nodeCountRef.current >= DENSE_GRAPH_NODE_THRESHOLD) {
          const rendered = renderedRef.current;
          moving.show(pending);
          clearTimeout(restTimerRef.current);
          if (
            detailTierOf(rendered.scale) === detailTierOf(pending.scale) &&
            // Half the margin, so that the next part is there before this one runs out.
            stillCovers(rendered, pending, viewportRef.current, GRAPH_VIEWPORT_OVERSCAN / 2)
          ) {
            restTimerRef.current = setTimeout(() => applyTransform(transformRef.current), REST_MS);
          } else applyTransform(pending);
          return;
        }
        renderedRef.current = pending;
        setTransform(pending);
        setCullingTransform(current =>
          shouldRecomputeCulling(current, pending) ? pending : current,
        );
      });
    },
    [applyTransform, moving, nodeCountRef, viewportRef],
  );
  // Together with what was rendered for it, though a gesture may have moved on since.
  useLayoutEffect(() => {
    if (Platform.OS !== 'web') moving.show(transformRef.current);
  }, [moving, transform]);
  useEffect(
    () => () => {
      cancelAnimationFrame(frameRef.current);
      clearTimeout(restTimerRef.current);
    },
    [],
  );
  return {
    transform,
    cullingTransform,
    transformRef,
    applyTransform,
    scheduleTransform,
    movingStyle: moving.style,
    watchTransform,
  };
}
