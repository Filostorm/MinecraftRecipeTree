import React, {useEffect, useMemo, useRef} from 'react';
import {StyleSheet, View} from 'react-native';
import {recipeImagePath, useData} from '../data/DataContext';
import {displayIngredientName} from '../data/ingredientTags';
import {projecteEmcIconItemKey} from '../data/projecteEmc';
import {canvasPicturesFor} from './canvasPictures';
import type {ItemPicture} from './canvasPainter';
import type {EdgeRect, GraphLayout, LaidNode} from './layout';
import type {SourceTreeNode} from './model';
import type {NodeActionPointer} from './nodeActions';
import type {NodeState} from './nodeStyles';
import type {GraphTransform} from './panGesture';
import {isOnHeader, overviewNodeAt} from './treeOverview';
import {TreeOverviewSurface, type OverviewContent} from './treeOverviewSurface';
import {useCanvasIcons} from './useCanvasIcons';

const LONG_PRESS_MS = 450;
/** Moving further than this is dragging the tree, not tapping it. */
const STILL = 6;

interface TreeOverviewCanvasProps {
  graph: GraphLayout;
  supplyEdges: readonly EdgeRect[];
  transform: GraphTransform;
  viewport: {w: number; h: number};
  plain: boolean;
  stateOf(node: LaidNode): NodeState;
  /** What to say about a node while the pointer rests on it. */
  titleOf(node: LaidNode, name: string): string;
  onTap(node: LaidNode, onHeader: boolean): void;
  onActions(node: LaidNode, pointer: NodeActionPointer): void;
}

/** A large tree from afar (web). The starting item is left out: it is a real node on top. */
export function TreeOverviewCanvas(props: TreeOverviewCanvasProps) {
  const {graph, supplyEdges, transform, viewport, plain, stateOf} = props;
  const data = useData();
  const icons = useCanvasIcons();
  const hostRef = useRef<View>(null);
  const surfaceRef = useRef<TreeOverviewSurface | null>(null);

  const itemOf = useMemo(() => {
    const known = new Map<string, ItemPicture>();
    return ({key, tag}: Parameters<OverviewContent['itemOf']>[0]) => {
      const id = `${key}|${tag ?? ''}`;
      let item = known.get(id);
      if (!item) {
        const iconKey = projecteEmcIconItemKey(key);
        const name = data.itemsByKey.get(key)?.n ?? key;
        item = {
          name: displayIngredientName(name, tag, data.descriptor.minecraftVersion),
          icon: data.imageUrl(data.itemsByKey.get(iconKey)?.icon),
          iconKey,
        };
        known.set(id, item);
      }
      return item;
    };
  }, [data]);
  const picturesOf = useMemo(() => {
    const known = new WeakMap<SourceTreeNode, string[]>();
    return (source: SourceTreeNode) => {
      let pictures = known.get(source);
      if (!pictures) {
        const {dir, recipe, mob} = source;
        const paths = mob
          ? [mob.icon]
          : dir && !recipe?.structure
            ? [recipe?.bg, recipe?.img].map(image => image && recipeImagePath(dir, image))
            : [];
        pictures = paths.flatMap(path => (path && data.imageUrl(path)) || []);
        known.set(source, pictures);
      }
      return pictures;
    };
  }, [data]);
  const latest = useRef({...props, itemOf});
  latest.current = {...props, itemOf};

  useEffect(() => {
    const host = hostRef.current as unknown as HTMLElement;
    const surface = new TreeOverviewSurface(host, icons, canvasPicturesFor(data.datasetIdentity));
    surfaceRef.current = surface;

    const find = (event: {clientX: number; clientY: number}) => {
      const {graph: shown, transform: current, viewport: room} = latest.current;
      const box = host.getBoundingClientRect();
      const screenX = ((event.clientX - box.left) * room.w) / box.width;
      const screenY = ((event.clientY - box.top) * room.h) / box.height;
      const y = (screenY - current.y) / current.scale;
      const node = overviewNodeAt(shown.nodes, (screenX - current.x) / current.scale, y, current.scale);
      return node && {node, onHeader: isOnHeader(node, y, current.scale)};
    };
    let pressedAt: {x: number; y: number} | null = null;
    let pressTimer = 0;
    const pointerDown = (event: PointerEvent) => {
      pressedAt = event.isPrimary ? {x: event.clientX, y: event.clientY} : null;
      window.clearTimeout(pressTimer);
      if (!pressedAt || event.pointerType === 'mouse') return;
      pressTimer = window.setTimeout(() => {
        pressedAt = null;
        const found = find(event);
        if (found) latest.current.onActions(found.node, event);
      }, LONG_PRESS_MS);
    };
    const moved = (event: MouseEvent) =>
      !pressedAt || Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > STILL;
    const mouseMove = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse') {
        if (moved(event)) window.clearTimeout(pressTimer);
        return;
      }
      if (event.buttons !== 0) return;
      const found = find(event);
      host.style.cursor = found ? 'pointer' : '';
      host.title = found
        ? latest.current.titleOf(found.node, latest.current.itemOf(found.node.item).name)
        : '';
    };
    const pointerEnd = () => window.clearTimeout(pressTimer);
    const click = (event: MouseEvent) => {
      if (moved(event)) return;
      const found = find(event);
      if (found) latest.current.onTap(found.node, found.onHeader);
    };
    const contextMenu = (event: MouseEvent) => {
      const found = find(event);
      if (!found) return;
      event.preventDefault();
      event.stopPropagation();
      window.clearTimeout(pressTimer);
      pressedAt = null;
      latest.current.onActions(found.node, event);
    };
    host.addEventListener('pointerdown', pointerDown);
    host.addEventListener('pointermove', mouseMove);
    host.addEventListener('pointerup', pointerEnd);
    host.addEventListener('pointercancel', pointerEnd);
    host.addEventListener('click', click);
    host.addEventListener('contextmenu', contextMenu);
    return () => {
      window.clearTimeout(pressTimer);
      host.removeEventListener('pointerdown', pointerDown);
      host.removeEventListener('pointermove', mouseMove);
      host.removeEventListener('pointerup', pointerEnd);
      host.removeEventListener('pointercancel', pointerEnd);
      host.removeEventListener('click', click);
      host.removeEventListener('contextmenu', contextMenu);
      surfaceRef.current = null;
      surface.destroy();
    };
  }, [data.datasetIdentity, icons]);

  // Before the browser paints, so that the starting item on top never runs ahead of the rest.
  React.useLayoutEffect(() => {
    surfaceRef.current?.move(transform, viewport);
  }, [transform, viewport]);
  useEffect(() => {
    surfaceRef.current?.move(latest.current.transform, latest.current.viewport);
    surfaceRef.current?.show({graph, supplyEdges, plain, itemOf, stateOf, picturesOf});
  }, [data.datasetIdentity, graph, icons, itemOf, picturesOf, plain, stateOf, supplyEdges]);

  return (
    <View
      ref={hostRef}
      accessibilityRole="image"
      accessibilityLabel={`The tree from afar, ${String(graph.nodes.length)} items and recipes. Zoom in to use them one by one, or open the map for a list.`}
      testID="tree-overview"
      style={styles.host}
    />
  );
}

const styles = StyleSheet.create({
  host: {
    ...StyleSheet.absoluteFill,
    overflow: 'hidden',
    // The canvas writes in the font of the element it is in.
    ...({fontFamily: 'System'} as object),
  },
});
