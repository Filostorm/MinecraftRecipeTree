import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Platform, ScrollView, StyleSheet, View, type LayoutChangeEvent} from 'react-native';
import {theme} from '../theme';
import {UiScaleFrame} from '../ui/nativeUiScale';
import {BubbleCanvas} from './BubbleCanvas';
import {BubbleField} from './bubbleField';
import {bubbleMapOf} from './bubbleMap';
import {GraphControlButton} from './GraphControlButton';
import {loadGraphToggle, saveGraphToggle} from './graphPreferences';
import type {ItemTreeNode} from './model';
import type {NodeActionPointer} from './nodeActions';
import {TreeMapCanvas} from './TreeMapCanvas';
import {MapChoice} from './TreeMapChoice';
import type {HeatMode} from './treeMapHeat';
import {pathToNode, type IndexedItem, type TreeIndex} from './treeMapIndex';
import {TreeMapItemCard, type RecipeActions} from './TreeMapItemCard';
import {useMapItems, type MapItems, type MappedTree} from './treeMapItems';
import {TreeMapLegend} from './TreeMapLegend';
import {TreeMapList} from './TreeMapList';
import {TreeMapTrail} from './TreeMapTrail';
import {useBoxMap} from './useBoxMap';

/** From this width on, the items are listed beside the map instead of over it. */
const ROOM_FOR_PANEL = 720;
const PANEL_WIDTH = 304;

type MapView = 'bubbles' | 'boxes';

const VIEWS: readonly {value: MapView; label: string}[] = [
  {value: 'bubbles', label: 'Bubbles'},
  {value: 'boxes', label: 'Boxes'},
];
const MODES: readonly {value: HeatMode; label: string}[] = [
  {value: 'uses', label: 'Uses'},
  {value: 'gathered', label: 'Gathered'},
];

/** Where the bubbles of a tree are, so that they are still there when the map opens again. */
const fields = new WeakMap<ItemTreeNode, BubbleField>();
function fieldFor(root: ItemTreeNode): BubbleField {
  const field = fields.get(root) ?? new BubbleField();
  fields.set(root, field);
  return field;
}

function useSize() {
  const [size, setSize] = useState({width: 0, height: 0});
  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const {width, height} = event.nativeEvent.layout;
    setSize(current =>
      current.width === width && current.height === height ? current : {width, height},
    );
  }, []);
  return [size, onLayout] as const;
}

export interface TreeMapViewProps {
  tree: MappedTree;
  /** The branch the map begins with, or null for the whole tree. */
  startAt: string | null;
  /** Nothing covers the map, so the keyboard is for it. */
  isInFront: boolean;
  onClose(): void;
  /** Gives an item its recipe wherever it is wanted; `place` is one that can have one. */
  onSetRecipe(place: ItemTreeNode, wantsAnother: boolean): void;
  onRemoveRecipe(places: readonly ItemTreeNode[]): void;
  /** Gets the way to a place, from the tree's own item down to it. */
  onShowInTree(path: readonly ItemTreeNode[]): void;
  onOpenItem(key: string): void;
  onMenu(node: ItemTreeNode, pointer?: NodeActionPointer): void;
  onGrab?(isGrabbed: boolean): void;
}

/** One place of an item, by ids that outlast an edit. */
interface Choice {
  nodeId: string;
  itemId: string;
}

/** The place that was chosen or, when an edit took it away, another one of the same item. */
function placeOf(index: TreeIndex, choice: Choice | null): ItemTreeNode | null {
  const places = (choice && index.itemsById.get(choice.itemId)?.places) ?? [];
  return places.find(place => place.id === choice?.nodeId) ?? places[0] ?? null;
}

function TreeMapScreen({
  tree,
  startAt,
  isInFront,
  onClose,
  onSetRecipe,
  onRemoveRecipe,
  onShowInTree,
  onOpenItem,
  onMenu,
  onGrab,
}: TreeMapViewProps) {
  const {root, direction} = tree;
  const [mode, setMode] = useState<HeatMode>('uses');
  const [view, setView] = useState<MapView>(() => (loadGraphToggle('mapBoxes') ? 'boxes' : 'bubbles'));
  const [showList, setShowList] = useState(false);
  const [screen, onScreenLayout] = useSize();
  const [mapSize, onMapLayout] = useSize();
  const items = useMapItems(tree, mode);
  const {index, amountAt, nameOf} = items;
  const boxes = useBoxMap(items, root, startAt, mapSize);
  const bubbles = useMemo(() => bubbleMapOf(index, root), [index, root]);
  const showsBubbles = view === 'bubbles';

  const [choice, setChoice] = useState<Choice | null>(() => {
    const start = startAt !== null && showsBubbles ? index.nodes.get(startAt) : undefined;
    return start ? {nodeId: start.id, itemId: index.itemOf(start).id} : null;
  });
  const chosen = placeOf(index, choice);
  const chosenItem = chosen && index.itemOf(chosen);
  const choose = (node: ItemTreeNode | null) =>
    setChoice(node && {nodeId: node.id, itemId: index.itemOf(node).id});
  const placesOf = useCallback((node: ItemTreeNode) => index.itemOf(node).places, [index]);
  /** On a phone the card lies over the map. */
  const [cardSize, onCardLayout] = useSize();

  const reveal = (node: ItemTreeNode) => {
    if (!showsBubbles) boxes.makeRoomFor(node);
    choose(node);
    setShowList(false);
  };
  /** Picks the place that needs the most of an item, out of those on the map if there are any. */
  const chooseItem = (item: IndexedItem) => {
    const onMap = showsBubbles ? [] : item.places.filter(place => boxes.places.has(place.id));
    reveal(
      (onMap.length > 0 ? onMap : item.places).reduce((most, place) =>
        (amountAt(place) ?? 0) > (amountAt(most) ?? 0) ? place : most,
      ),
    );
  };
  const stepToPlace = (by: 1 | -1) => {
    if (!chosen) return;
    const all = placesOf(chosen);
    reveal(all[(all.indexOf(chosen) + by + all.length) % all.length]);
  };
  const tapBubble = (item: IndexedItem | null) => {
    if (!item) {
      choose(null);
      return;
    }
    chooseItem(item);
    const place = items.openPlaceOf(item);
    if (place) onSetRecipe(place, false);
  };
  const enter = (node: ItemTreeNode) => {
    boxes.enter(node);
    // It is the whole map now, so there is nothing left to bring out.
    if (chosen === node) choose(null);
  };
  const lookCloser = (node: ItemTreeNode) => {
    const closer = boxes.closerTo(node);
    if (closer) enter(closer);
  };
  const changeView = (next: MapView) => {
    if (next === 'boxes' && chosen) boxes.makeRoomFor(chosen);
    setView(next);
    saveGraphToggle('mapBoxes', next === 'boxes');
  };

  useEffect(() => {
    if (Platform.OS !== 'web' || !isInFront) return undefined;
    const goBack = (event: KeyboardEvent) => {
      // A dialog over the map closes itself with the same key.
      if (event.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      else if (showList) setShowList(false);
      else if (chosen) choose(null);
      else if (!showsBubbles && boxes.trail.length > 1) boxes.leave();
      else onClose();
    };
    document.addEventListener('keydown', goBack, true);
    return () => document.removeEventListener('keydown', goBack, true);
  });

  const hasPanel = screen.width >= ROOM_FOR_PANEL;
  const chosenRect = chosen && boxes.places.get(chosen.id);
  // Bubbles make way for the card, but the boxes stay where they are.
  const cardIsOnTop =
    !showsBubbles && chosenRect && chosenRect.y + chosenRect.h / 2 > mapSize.height / 2;
  const hasFloatingCard = !hasPanel && !showList && chosen !== null;
  const closer = chosen && !showsBubbles && boxes.closerTo(chosen);
  const choices = (
    <>
      <MapChoice
        label="What the map is made of"
        options={VIEWS}
        value={view}
        onChange={changeView}
      />
      {direction === 'inputs' && (
        <MapChoice
          label="What the colours show"
          options={MODES}
          value={mode}
          onChange={setMode}
        />
      )}
    </>
  );
  const card = chosen && chosenItem && (
    <TreeMapItemCard
      node={chosen}
      items={items}
      recipe={recipeActionsFor(tree, items, chosenItem, onSetRecipe, onRemoveRecipe)}
      asWhole={showsBubbles}
      compact={!hasPanel}
      canGather={direction === 'inputs'}
      onChooseItem={chooseItem}
      onStep={stepToPlace}
      onEnter={closer ? () => enter(closer) : undefined}
      onShowInTree={() => onShowInTree(pathToNode(index, chosen))}
      onOpenItem={() => onOpenItem(chosen.key)}
      onClose={() => choose(null)}
    />
  );
  const list = (
    <TreeMapList items={items} mode={mode} chosen={chosenItem} onChoose={chooseItem} />
  );

  // How much room there is for the map depends on whether the list goes beside it.
  if (screen.width === 0) return <View style={styles.screen} onLayout={onScreenLayout} />;
  return (
    <View style={styles.screen} onLayout={onScreenLayout}>
      <View style={styles.bar}>
        <GraphControlButton
          icon="previous"
          label="Tree"
          accessibilityLabel="Back to the tree"
          metricsId="graph.map.close"
          onPress={onClose}
        />
        <TreeMapTrail
          trail={showsBubbles ? [root] : boxes.trail}
          runsThrough={showsBubbles ? [] : boxes.map.trunk.slice(1)}
          nameOf={nameOf}
          onGoTo={showsBubbles ? reveal : boxes.goTo}
          onChoose={reveal}
        />
        {hasPanel ? (
          choices
        ) : (
          <GraphControlButton
            icon={showList ? 'map' : 'items'}
            label={showList ? 'Map' : 'List'}
            accessibilityLabel={showList ? 'Show the map' : 'List the items'}
            metricsId="graph.map.list"
            onPress={() => setShowList(!showList)}
          />
        )}
      </View>
      {!hasPanel && <View style={styles.secondBar}>{choices}</View>}
      <View style={styles.body}>
        <View style={styles.main}>
          <View style={styles.map} onLayout={onMapLayout}>
            {mapSize.width > 0 && showsBubbles && (
              <BubbleCanvas
                map={bubbles}
                field={fieldFor(root)}
                room={mapSize}
                label={`Every item ${nameOf(root)} takes, as large as how many it takes and coloured by how often it is used`}
                lookOf={items.bubbleLook}
                noteOf={items.itemNote}
                chosen={chosenItem}
                clearHeight={mapSize.height - (hasFloatingCard ? cardSize.height : 0)}
                onChoose={tapBubble}
                onMenu={(item, pointer) => onMenu(item.places[0], pointer)}
                onGrab={onGrab}
              />
            )}
            {mapSize.width > 0 && !showsBubbles && (
              <TreeMapCanvas
                map={boxes.map}
                label={`Map of everything that goes into ${nameOf(boxes.focus)}`}
                lookOf={items.lookOf}
                noteOf={items.noteOf}
                placesOf={placesOf}
                chosen={chosen}
                onChoose={choose}
                onLookCloser={lookCloser}
                onEnter={enter}
                onLeave={boxes.leave}
                onMenu={onMenu}
                onGrab={onGrab}
              />
            )}
            {hasFloatingCard && (
              <View
                style={[styles.floatingCard, cardIsOnTop ? styles.atTop : styles.atBottom]}
                onLayout={onCardLayout}>
                {card}
              </View>
            )}
          </View>
          <TreeMapLegend
            items={items}
            mode={mode}
            direction={direction}
            bubbles={showsBubbles}
          />
          {!hasPanel && (
            <View style={[styles.listOverMap, !showList && styles.hidden]}>{list}</View>
          )}
        </View>
        {hasPanel && (
          <View style={styles.panel}>
            {card && <ScrollView style={styles.cardRoom}>{card}</ScrollView>}
            {list}
          </View>
        )}
      </View>
    </View>
  );
}

/** What there is to do about the recipe of an item, given what it has. */
function recipeActionsFor(
  {canOpen}: MappedTree,
  {openPlaceOf}: MapItems,
  item: IndexedItem,
  onSet: TreeMapViewProps['onSetRecipe'],
  onRemove: TreeMapViewProps['onRemoveRecipe'],
): RecipeActions {
  const {places} = item;
  const open = openPlaceOf(item);
  const made = places.filter(
    place => place.source ?? place.collapsedSource ?? place.deferredRecipeExpansion,
  );
  return {
    isRaw: made.length === 0 && !places.some(canOpen),
    ...(open ? {onSet: () => onSet(open, false)} : {}),
    ...(made.length > 0
      ? {onChange: () => onSet(made[0], true), onRemove: () => onRemove(places)}
      : {}),
  };
}

/** The whole tree at a glance, with everything there is to look up about its items. */
export function TreeMapView(props: TreeMapViewProps) {
  return (
    <View style={styles.cover}>
      <UiScaleFrame>
        <TreeMapScreen {...props} />
      </UiScaleFrame>
    </View>
  );
}

const styles = StyleSheet.create({
  /** Over the tree and its controls, below what the tree has to say. */
  cover: {...StyleSheet.absoluteFill, zIndex: 25, backgroundColor: theme.bg},
  screen: {flex: 1},
  bar: {flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10},
  secondBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 10,
    paddingBottom: 10,
  },
  body: {flex: 1, minHeight: 0, flexDirection: 'row'},
  main: {flex: 1, minWidth: 0},
  map: {flex: 1, minHeight: 0, marginHorizontal: 10},
  floatingCard: {position: 'absolute', left: 0, right: 0, zIndex: 2},
  atTop: {top: 0},
  atBottom: {bottom: 0},
  listOverMap: {...StyleSheet.absoluteFill, backgroundColor: theme.bg},
  hidden: {display: 'none'},
  panel: {
    width: PANEL_WIDTH,
    marginRight: 10,
    marginBottom: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panel,
    overflow: 'hidden',
  },
  /** Something made from thirty things has a long card, but the list keeps some room. */
  cardRoom: {flexGrow: 0, flexShrink: 1, maxHeight: '70%'},
});
