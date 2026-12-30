import React, {useState} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {AppIcon} from '../components/AppIcon';
import {ItemIcon} from '../components/ItemIcon';
import {formatFullQuantity} from '../data/ingredientQuantities';
import {theme} from '../theme';
import {GraphControlButton} from './GraphControlButton';
import type {ItemTreeNode, SourceTreeNode} from './model';
import {SourcePreview} from './SourcePreview';
import {countPlaces, isDone, type MapItems} from './treeMapItems';
import {
  goesInto,
  madeFrom,
  pathToNode,
  sourcesOf,
  type IndexedItem,
  type ItemRelation,
} from './treeMapIndex';

const FEW_RELATIONS = 6;

/** An item's picture on the colour it has on the map. */
export function ItemTile({itemKey, fill}: {itemKey: string; fill: string}) {
  return (
    <View style={[styles.tile, {backgroundColor: fill}]}>
      <ItemIcon itemKey={itemKey} size={32} />
    </View>
  );
}

function IconButton({
  icon,
  label,
  onPress,
}: {
  icon: 'close' | 'previous' | 'next';
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={8}
      style={styles.iconButton}
      onPress={onPress}>
      <AppIcon name={icon} size={18} color={theme.text} />
    </Pressable>
  );
}

/** The items on the other side of a recipe, each of which can be looked at in turn. */
function Relations({
  title,
  relations,
  inOneRow,
  nameOf,
  onChoose,
}: {
  title: string;
  relations: readonly ItemRelation[];
  /** In the same row as other relations. */
  inOneRow: boolean;
  nameOf: MapItems['nameOf'];
  onChoose: (item: IndexedItem) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  if (relations.length === 0) return null;
  const shown = showAll || inOneRow ? relations : relations.slice(0, FEW_RELATIONS);
  const chips = (
    <>
      {shown.map(({item, places}) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={`${nameOf(item)}, ${countPlaces(places)}`}
          style={styles.chip}
          onPress={() => onChoose(item)}>
          <ItemIcon itemKey={item.key} size={16} />
          <Text style={styles.chipText} numberOfLines={1}>
            {nameOf(item)}
          </Text>
          {places > 1 && <Text style={styles.chipCount}>{places}</Text>}
        </Pressable>
      ))}
      {shown.length < relations.length && (
        <Pressable
          accessibilityRole="button"
          style={styles.chip}
          onPress={() => setShowAll(true)}>
          <Text style={styles.chipText}>{relations.length - shown.length} more</Text>
        </Pressable>
      )}
    </>
  );
  const heading = <Text style={styles.relationsTitle}>{title}</Text>;
  if (inOneRow) {
    return (
      <>
        {heading}
        {chips}
      </>
    );
  }
  return (
    <View style={styles.relations}>
      {heading}
      <View style={styles.chips}>{chips}</View>
    </View>
  );
}

/** Rows of things that may be too many for a narrow card, which then scrolls them sideways. */
function Row({scrolls, children}: {scrolls: boolean; children: React.ReactNode}) {
  if (!scrolls) return <View style={styles.wrappingRow}>{children}</View>;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.scrollingRow}>
      {children}
    </ScrollView>
  );
}

/** The recipes an item is made with, just as JEI shows them. More than one go side by side. */
function Recipes({sources, name}: {sources: readonly SourceTreeNode[]; name: string}) {
  if (sources.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.recipes}>
      {sources.map(source => (
        <View key={source.id} style={styles.recipe}>
          <Text style={styles.dim} numberOfLines={1}>
            {source.kind === 'recipe'
              ? source.catTitle ?? 'Recipe'
              : source.kind === 'mob'
                ? 'Mob drop'
                : 'Mining'}
          </Text>
          <SourcePreview source={source} name={name} animateMobs={false} />
        </View>
      ))}
    </ScrollView>
  );
}

/** "In Reactor › … › Casing › Plate": where a place is, without spelling out a trunk of twenty. */
function pathText(path: readonly ItemTreeNode[], nameOf: MapItems['nameOf']): string {
  const names = path.slice(0, -1).map(nameOf);
  const shown = names.length > 4 ? [names[0], '…', ...names.slice(-2)] : names;
  return shown.join(' › ');
}

/** What can be done about the recipe of an item. Whatever is left out is not on offer. */
export interface RecipeActions {
  /** Says that the pack has nothing to make it with. */
  isRaw: boolean;
  onSet?: () => void;
  onChange?: () => void;
  onRemove?: () => void;
}

/** One item of the map: how many it takes, where, what it is made from and what it goes into. */
export function TreeMapItemCard({
  node,
  items,
  recipe,
  asWhole,
  compact,
  canGather,
  onChooseItem,
  onStep,
  onEnter,
  onShowInTree,
  onOpenItem,
  onClose,
}: {
  node: ItemTreeNode;
  items: MapItems;
  recipe: RecipeActions;
  /** About the item wherever it is wanted, rather than about one of the places. */
  asWhole: boolean;
  /** Lies over the map on a phone, so it keeps to a few rows. */
  compact: boolean;
  canGather: boolean;
  onChooseItem: (item: IndexedItem) => void;
  /** Goes to the next or the previous place that asks for the same item. */
  onStep: (by: 1 | -1) => void;
  /** Left out where the map already shows all there is of it. */
  onEnter?: () => void;
  onShowInTree: () => void;
  onOpenItem: () => void;
  onClose: () => void;
}) {
  const {index, nameOf, modOf, amountAt, lookOf, itemLook, isSupplied, progressOf, setGathered} =
    items;
  const item = index.itemOf(node);
  const {places} = item;
  const repeated = places.length > 1;
  const name = nameOf(node);
  const here = formatFullQuantity(node.key, amountAt(node));
  const inAll = formatFullQuantity(item.key, item.amount);
  const doneEverywhere = places.every(place => isDone(progressOf(place)));
  const doneHere = asWhole ? doneEverywhere : isDone(progressOf(node));
  const gathers = asWhole ? places : [node];
  const canTick = canGather && gathers.some(place => progressOf(place).total > 0);
  const figureLabel = isSupplied(node)
    ? 'left to get: byproducts bring in the rest'
    : asWhole
      ? `needed${repeated ? ` in ${places.length} places` : ''}${recipe.isRaw ? ' · has no recipe' : ''}`
      : repeated
        ? `here · ${inAll} in all`
        : 'needed';

  const actions = (
    <>
      {recipe.onSet && (
        <GraphControlButton
          label={recipe.onChange ? 'Set the rest' : 'Set recipe'}
          accessibilityLabel={`Choose what to make ${name} with`}
          metricsId="graph.map.set-recipe"
          active
          onPress={recipe.onSet}
        />
      )}
      {recipe.onChange && (
        <GraphControlButton
          label="Change recipe"
          metricsId="graph.map.change-recipe"
          onPress={recipe.onChange}
        />
      )}
      {recipe.onRemove && (
        <GraphControlButton
          label="Remove recipe"
          metricsId="graph.map.remove-recipe"
          onPress={recipe.onRemove}
        />
      )}
      {onEnter && (
        <GraphControlButton label="Zoom in" metricsId="graph.map.enter" onPress={onEnter} />
      )}
      <GraphControlButton
        label="Show in tree"
        metricsId="graph.map.show-in-tree"
        onPress={onShowInTree}
      />
      {canTick && (
        <GraphControlButton
          label={doneHere ? '✓ Gathered' : repeated && !asWhole ? 'Got it here' : 'Got it'}
          accessibilityLabel={doneHere ? 'Mark as not gathered' : 'Mark as gathered'}
          metricsId="graph.map.gather"
          active={doneHere}
          onPress={() => setGathered(gathers, !doneHere)}
        />
      )}
      {canTick && !asWhole && repeated && !doneEverywhere && (
        <GraphControlButton
          label={`Got all ${places.length}`}
          accessibilityLabel={`Mark as gathered in all ${places.length} places`}
          metricsId="graph.map.gather-all"
          onPress={() => setGathered(places, true)}
        />
      )}
      <GraphControlButton
        label="Item page"
        metricsId="graph.map.open-item"
        onPress={onOpenItem}
      />
    </>
  );

  const figures = (
    <View style={styles.figures}>
      <Text style={compact ? styles.smallFigure : styles.figure}>{asWhole ? inAll : here}</Text>
      <Text style={styles.figureLabel} numberOfLines={compact ? 1 : undefined}>
        {figureLabel}
      </Text>
    </View>
  );
  const steps = repeated && !asWhole && (
    <View style={styles.steps}>
      <Text style={styles.dim}>
        Place {places.indexOf(node) + 1} of {places.length}
      </Text>
      <IconButton icon="previous" label="Previous place" onPress={() => onStep(-1)} />
      <IconButton icon="next" label="Next place" onPress={() => onStep(1)} />
    </View>
  );
  const path = !asWhole && (
    <Text style={[styles.dim, compact && styles.compactPath]} numberOfLines={compact ? 1 : 3}>
      {pathText(pathToNode(index, node), nameOf)}
    </Text>
  );
  const relations = (
    <>
      <Relations
        key={`from-${item.id}`}
        title="Made from"
        relations={madeFrom(index, item)}
        inOneRow={compact}
        nameOf={nameOf}
        onChoose={onChooseItem}
      />
      <Relations
        key={`into-${item.id}`}
        title="Goes into"
        relations={goesInto(index, item)}
        inOneRow={compact}
        nameOf={nameOf}
        onChoose={onChooseItem}
      />
    </>
  );

  return (
    <View style={compact ? styles.compactCard : styles.card} accessibilityLabel={name}>
      <View style={styles.head}>
        <ItemTile itemKey={node.key} fill={(asWhole ? itemLook(item) : lookOf(node)).fill} />
        <View style={styles.headCopy}>
          <Text style={styles.name} numberOfLines={compact ? 1 : 2}>
            {name}
          </Text>
          {compact ? (
            figures
          ) : (
            <Text style={styles.dim} numberOfLines={1}>
              {modOf(node) ?? 'Unknown mod'}
            </Text>
          )}
        </View>
        <IconButton icon="close" label="Close item details" onPress={onClose} />
      </View>

      {compact ? (
        !asWhole && (
          <View style={styles.numbers}>
            {path}
            {steps}
          </View>
        )
      ) : (
        <>
          <View style={styles.numbers}>
            {figures}
            {steps}
          </View>
          {path}
        </>
      )}

      <Recipes
        key={`recipes-${item.id}`}
        sources={sourcesOf(item, asWhole ? undefined : node)}
        name={name}
      />
      <Row scrolls={compact}>{actions}</Row>
      {compact ? <Row scrolls>{relations}</Row> : relations}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: 40,
    height: 40,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconButton: {
    width: 30,
    height: 30,
    borderRadius: 7,
    alignItems: 'center',
    justifyContent: 'center',
  },
  card: {
    gap: 9,
    padding: 12,
    borderBottomWidth: 1,
    borderColor: theme.border,
  },
  compactCard: {
    gap: 7,
    padding: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panel,
    ...(Platform.OS === 'web'
      ? ({boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)'} as object)
      : {shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: {width: 0, height: 4}}),
  },
  head: {flexDirection: 'row', alignItems: 'center', gap: 10},
  headCopy: {flex: 1, minWidth: 0},
  name: {color: theme.text, fontSize: 15, fontWeight: '700'},
  dim: {color: theme.textDim, fontSize: 11, lineHeight: 16},
  numbers: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 10,
    rowGap: 4,
  },
  figures: {flexShrink: 1, flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6},
  figure: {color: theme.text, fontSize: 20, fontWeight: '700'},
  smallFigure: {color: theme.text, fontSize: 14, fontWeight: '700'},
  compactPath: {flexShrink: 1},
  figureLabel: {flexShrink: 1, color: theme.textDim, fontSize: 12},
  steps: {flexDirection: 'row', alignItems: 'center', gap: 2},
  recipes: {gap: 12, alignItems: 'flex-start'},
  recipe: {gap: 3, alignItems: 'flex-start'},
  relations: {gap: 5},
  relationsTitle: {color: theme.textDim, fontSize: 11, fontWeight: '600'},
  chips: {flexDirection: 'row', flexWrap: 'wrap', gap: 5},
  chip: {
    maxWidth: 190,
    minHeight: Platform.OS === 'web' ? 26 : 34,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panelAlt,
  },
  chipText: {flexShrink: 1, color: theme.text, fontSize: 11},
  chipCount: {color: theme.textDim, fontSize: 11, fontWeight: '700'},
  wrappingRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  scrollingRow: {alignItems: 'center', gap: 6, paddingRight: 10},
});
