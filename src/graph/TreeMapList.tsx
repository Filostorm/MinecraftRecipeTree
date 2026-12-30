import React, {useCallback, useMemo, useState} from 'react';
import {FlatList, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {SearchBar} from '../components/SearchBar';
import {fuzzySearchScore, normalizeSearchText} from '../data/fuzzySearch';
import {theme} from '../theme';
import {controlState} from '../ui/controlState';
import {MapChoice} from './TreeMapChoice';
import {ItemTile} from './TreeMapItemCard';
import {heatAmount, type HeatMode} from './treeMapHeat';
import type {IndexedItem} from './treeMapIndex';
import {countPlaces, isDone, type MapItems} from './treeMapItems';

type ItemKind = 'ends' | 'made' | 'all';

const KINDS: readonly {value: ItemKind; label: string}[] = [
  {value: 'ends', label: 'To get'},
  {value: 'made', label: 'Crafted'},
  {value: 'all', label: 'All'},
];

const ROW_HEIGHT = 52;

const ListRow = React.memo(function ListRow({
  item,
  name,
  value,
  fill,
  chosen,
  onChoose,
}: {
  item: IndexedItem;
  name: string;
  value: string;
  fill: string;
  chosen: boolean;
  onChoose: (item: IndexedItem) => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      {...controlState({selected: chosen})}
      accessibilityLabel={`${name}, ${value}, ${countPlaces(item.places.length)}`}
      style={[styles.row, chosen && styles.rowChosen]}
      onPress={() => onChoose(item)}>
      <ItemTile itemKey={item.key} fill={fill} />
      <View style={styles.rowCopy}>
        <Text style={styles.rowName} numberOfLines={1}>
          {name}
        </Text>
        <Text style={styles.rowPlaces}>{countPlaces(item.places.length)}</Text>
      </View>
      <Text style={styles.rowValue}>{value}</Text>
    </Pressable>
  );
});

/** Every item of the tree once, the one that matters most first. The map in words. */
export function TreeMapList({
  items,
  mode,
  chosen,
  onChoose,
}: {
  items: MapItems;
  mode: HeatMode;
  chosen: IndexedItem | null;
  onChoose: (item: IndexedItem) => void;
}) {
  const {index, nameOf, itemLook, progressOf} = items;
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<ItemKind>('ends');

  const sorted = useMemo(() => {
    const isGathered = (item: IndexedItem) => item.places.every(place => isDone(progressOf(place)));
    const amountOf = (item: IndexedItem) => heatAmount(item.key, item.amount) ?? -1;
    const rankOf = (item: IndexedItem): [number, number] => [
      mode === 'gathered' && isGathered(item) ? 0 : 1,
      amountOf(item),
    ];
    return index.items
      .map(item => ({item, rank: rankOf(item), words: [normalizeSearchText(nameOf(item))]}))
      .sort((left, right) =>
        left.rank[0] === right.rank[0]
          ? Number(right.rank[1] > left.rank[1]) - Number(right.rank[1] < left.rank[1])
          : right.rank[0] - left.rank[0],
      );
  }, [index, mode, nameOf, progressOf]);

  const shown = useMemo(() => {
    const words = normalizeSearchText(query);
    if (words) {
      return sorted
        .flatMap(({item, words: fields}) => {
          const score = fuzzySearchScore(words, fields);
          return score === null ? [] : {item, score};
        })
        .sort((left, right) => left.score - right.score)
        .map(({item}) => item);
    }
    return sorted
      .map(({item}) => item)
      .filter(item => kind === 'all' || (item.crafted > 0) === (kind === 'made'));
  }, [kind, query, sorted]);

  const chosenId = chosen?.id;
  const renderRow = useCallback(
    ({item}: {item: IndexedItem}) => {
      const {name, value, fill} = itemLook(item);
      return (
        <ListRow
          item={item}
          name={name}
          value={value}
          fill={fill}
          chosen={item.id === chosenId}
          onChoose={onChoose}
        />
      );
    },
    [chosenId, itemLook, onChoose],
  );

  return (
    <View style={styles.list}>
      <SearchBar value={query} onChange={setQuery} placeholder="Find an item" />
      <View style={styles.filter}>
        <MapChoice
          label="Which items to list"
          options={KINDS}
          value={query ? 'all' : kind}
          onChange={setKind}
        />
        <Text style={styles.count}>{shown.length.toLocaleString()}</Text>
      </View>
      <FlatList
        data={shown}
        renderItem={renderRow}
        keyExtractor={item => item.id}
        getItemLayout={(_data, position) => ({
          length: ROW_HEIGHT,
          offset: ROW_HEIGHT * position,
          index: position,
        })}
        initialNumToRender={16}
        windowSize={5}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text style={styles.empty}>
            {query ? 'Nothing here goes by that name.' : 'Nothing here yet.'}
          </Text>
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: {flex: 1, minHeight: 0},
  filter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  count: {color: theme.textDim, fontSize: 11},
  row: {
    height: ROW_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    ...(Platform.OS === 'web' ? ({cursor: 'pointer'} as object) : null),
  },
  rowChosen: {backgroundColor: theme.panelAlt},
  rowCopy: {flex: 1, minWidth: 0},
  rowName: {color: theme.text, fontSize: 13},
  rowPlaces: {color: theme.textDim, fontSize: 11, marginTop: 1},
  rowValue: {color: theme.text, fontSize: 13, fontWeight: '700'},
  empty: {color: theme.textDim, fontSize: 12, padding: 16, textAlign: 'center'},
});
