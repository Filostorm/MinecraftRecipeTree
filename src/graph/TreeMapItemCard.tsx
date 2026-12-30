import React, {useState} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {AppIcon} from '../components/AppIcon';
import {ItemIcon} from '../components/ItemIcon';
import {formatFullQuantity} from '../data/ingredientQuantities';
import {theme} from '../theme';
import {GraphControlButton} from './GraphControlButton';
import type {SourceTreeNode} from './model';
import {SourcePreview} from './SourcePreview';
import {countPlaces, isDone, type MapItems} from './treeMapItems';
import {
  goesInto,
  madeFrom,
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
  icon: 'close';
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
  item,
  items,
  recipe,
  compact,
  canGather,
  onChooseItem,
  onShowInTree,
  onOpenItem,
  onClose,
}: {
  item: IndexedItem;
  items: MapItems;
  recipe: RecipeActions;
  /** Lies over the map on a phone, so it keeps to a few rows. */
  compact: boolean;
  canGather: boolean;
  onChooseItem: (item: IndexedItem) => void;
  onShowInTree: () => void;
  onOpenItem: () => void;
  onClose: () => void;
}) {
  const {index, nameOf, modOf, itemLook, isSupplied, progressOf, setGathered} = items;
  const {places} = item;
  const name = nameOf(item);
  const done = places.every(place => isDone(progressOf(place)));
  const canTick = canGather && places.some(place => progressOf(place).total > 0);
  const figureLabel = places.every(isSupplied)
    ? 'left to get: byproducts bring in the rest'
    : `needed${places.length > 1 ? ` in ${places.length} places` : ''}${recipe.isRaw ? ' · has no recipe' : ''}`;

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
      <GraphControlButton
        label="Show in tree"
        metricsId="graph.map.show-in-tree"
        onPress={onShowInTree}
      />
      {canTick && (
        <GraphControlButton
          label={done ? '✓ Got it' : 'Got it'}
          accessibilityLabel={done ? 'Mark as not gathered' : 'Mark as gathered'}
          metricsId="graph.map.gather"
          active={done}
          onPress={() => setGathered(places, !done)}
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
      <Text style={compact ? styles.smallFigure : styles.figure}>
        {formatFullQuantity(item.key, item.amount)}
      </Text>
      <Text style={styles.figureLabel} numberOfLines={compact ? 1 : undefined}>
        {figureLabel}
      </Text>
    </View>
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
        <ItemTile itemKey={item.key} fill={itemLook(item).fill} />
        <View style={styles.headCopy}>
          <Text style={styles.name} numberOfLines={compact ? 1 : 2}>
            {name}
          </Text>
          {compact ? (
            figures
          ) : (
            <Text style={styles.dim} numberOfLines={1}>
              {modOf(item) ?? 'Unknown mod'}
            </Text>
          )}
        </View>
        <IconButton icon="close" label="Close item details" onPress={onClose} />
      </View>

      {!compact && figures}

      <Recipes
        key={`recipes-${item.id}`}
        sources={sourcesOf(item)}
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
  figures: {flexShrink: 1, flexDirection: 'row', alignItems: 'baseline', flexWrap: 'wrap', gap: 6},
  figure: {color: theme.text, fontSize: 20, fontWeight: '700'},
  smallFigure: {color: theme.text, fontSize: 14, fontWeight: '700'},
  figureLabel: {flexShrink: 1, color: theme.textDim, fontSize: 12},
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
