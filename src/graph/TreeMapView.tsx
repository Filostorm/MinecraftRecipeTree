import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text, View, type LayoutChangeEvent} from 'react-native';
import {ItemIcon} from '../components/ItemIcon';
import {theme} from '../theme';
import {UiScaleFrame} from '../ui/nativeUiScale';
import {BubbleCanvas} from './BubbleCanvas';
import {BubbleField} from './bubbleField';
import {bubbleMapOf} from './bubbleMap';
import {GraphControlButton} from './GraphControlButton';
import type {ItemTreeNode} from './model';
import type {NodeActionPointer} from './nodeActions';
import {pathToNode, type IndexedItem, type TreeIndex} from './treeMapIndex';
import {TreeMapItemCard, type RecipeActions} from './TreeMapItemCard';
import {useMapItems, type MapItems, type MappedTree} from './treeMapItems';
import {TreeMapLegend} from './TreeMapLegend';
import {TreeMapList} from './TreeMapList';

/** From this width on, the items are listed beside the map instead of over it. */
const ROOM_FOR_PANEL = 720;
const PANEL_WIDTH = 304;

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
  /** The place whose item the map begins with, or null for none in particular. */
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
  const [showList, setShowList] = useState(false);
  const [screen, onScreenLayout] = useSize();
  const [mapSize, onMapLayout] = useSize();
  const items = useMapItems(tree);
  const {index, amountAt, nameOf} = items;
  const bubbles = useMemo(() => bubbleMapOf(index, root), [index, root]);

  const [choice, setChoice] = useState<Choice | null>(() => {
    const start = startAt !== null ? index.nodes.get(startAt) : undefined;
    return start ? {nodeId: start.id, itemId: index.itemOf(start).id} : null;
  });
  const chosen = placeOf(index, choice);
  const chosenItem = chosen && index.itemOf(chosen);
  const choose = (node: ItemTreeNode | null) =>
    setChoice(node && {nodeId: node.id, itemId: index.itemOf(node).id});
  /** On a phone the card lies over the map. */
  const [cardSize, onCardLayout] = useSize();

  /** Picks the place that needs the most of an item, which is the one to show in the tree. */
  const chooseItem = (item: IndexedItem) => {
    choose(
      item.places.reduce((most, place) =>
        (amountAt(place) ?? 0) > (amountAt(most) ?? 0) ? place : most,
      ),
    );
    setShowList(false);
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
  useEffect(() => {
    if (Platform.OS !== 'web' || !isInFront) return undefined;
    const goBack = (event: KeyboardEvent) => {
      // A dialog over the map closes itself with the same key.
      if (event.key !== 'Escape' || document.querySelector('[role="dialog"]')) return;
      if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
      else if (showList) setShowList(false);
      else if (chosen) choose(null);
      else onClose();
    };
    document.addEventListener('keydown', goBack, true);
    return () => document.removeEventListener('keydown', goBack, true);
  });

  const hasPanel = screen.width >= ROOM_FOR_PANEL;
  const hasFloatingCard = !hasPanel && !showList && chosen !== null;
  const card = chosen && chosenItem && (
    <TreeMapItemCard
      item={chosenItem}
      items={items}
      recipe={recipeActionsFor(tree, items, chosenItem, onSetRecipe, onRemoveRecipe)}
      compact={!hasPanel}
      canGather={direction === 'inputs'}
      onChooseItem={chooseItem}
      onShowInTree={() => onShowInTree(pathToNode(index, chosen))}
      onOpenItem={() => onOpenItem(chosen.key)}
      onClose={() => choose(null)}
    />
  );
  const list = (
    <TreeMapList items={items} chosen={chosenItem} onChoose={chooseItem} />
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
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={nameOf(root)}
          style={styles.title}
          onPress={() => chooseItem(index.itemOf(root))}>
          <ItemIcon itemKey={root.key} size={16} />
          <Text style={styles.titleText} numberOfLines={1}>
            {nameOf(root)}
          </Text>
        </Pressable>
        {!hasPanel && (
          <GraphControlButton
            icon={showList ? 'map' : 'items'}
            label={showList ? 'Map' : 'List'}
            accessibilityLabel={showList ? 'Show the map' : 'List the items'}
            metricsId="graph.map.list"
            onPress={() => setShowList(!showList)}
          />
        )}
      </View>
      <View style={styles.body}>
        <View style={styles.main}>
          <View style={styles.map} onLayout={onMapLayout}>
            {mapSize.width > 0 && (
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
            {hasFloatingCard && (
              <View
                style={styles.floatingCard} onLayout={onCardLayout}>
                {card}
              </View>
            )}
          </View>
          <TreeMapLegend items={items} direction={direction} />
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
  title: {
    flex: 1,
    minWidth: 0,
    minHeight: Platform.OS === 'web' ? 36 : 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  titleText: {flexShrink: 1, color: theme.text, fontSize: 13, fontWeight: '700'},
  body: {flex: 1, minHeight: 0, flexDirection: 'row'},
  main: {flex: 1, minWidth: 0},
  map: {flex: 1, minHeight: 0, marginHorizontal: 10},
  floatingCard: {position: 'absolute', left: 0, right: 0, bottom: 0, zIndex: 2},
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
