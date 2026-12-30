import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {theme} from '../theme';
import type {GraphDirection} from './direction';
import {heatColor, heatStepLabel, type HeatMode} from './treeMapHeat';
import type {MapItems} from './treeMapItems';

function Swatch({color, ink, label}: {color: string; ink?: string; label: string}) {
  return (
    <View style={styles.key}>
      <View style={[styles.swatch, {backgroundColor: color}]}>
        {ink && <Text style={[styles.mark, {color: ink}]}>✓</Text>}
      </View>
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

/** How the bubbles show what has a recipe and what does not. */
function BubbleKeys({made, chooses}: {made: string; chooses: string}) {
  return (
    <>
      <View style={styles.key}>
        <View style={[styles.bubble, styles.full]} />
        <Text style={styles.text}>To get</Text>
      </View>
      <View style={styles.key}>
        <View style={[styles.bubble, styles.ring]} />
        <Text style={styles.text}>{made}</Text>
      </View>
      <View style={styles.key}>
        <View style={[styles.bubble, styles.badge]}>
          <Text style={styles.plus}>+</Text>
        </View>
        <Text style={styles.text}>{chooses}</Text>
      </View>
    </>
  );
}

/** What the colours of the map stand for, and how much there is on it. */
export function TreeMapLegend({
  items,
  mode,
  direction,
  bubbles,
}: {
  items: MapItems;
  mode: HeatMode;
  direction: GraphDirection;
  bubbles: boolean;
}) {
  const {palette, scale, index, ends} = items;
  const makes = direction === 'inputs';
  const colored = makes ? 'Times used' : 'Times made';
  return (
    <View style={styles.legend}>
      <View style={styles.keys}>
        {mode === 'gathered' ? (
          <>
            <Swatch color={heatColor(palette, scale, 0).fill} label="Still to get" />
            <Swatch color={palette.done} ink="#ffffff" label="Gathered" />
          </>
        ) : (
          <View
            accessible
            accessibilityLabel={`${colored}: the colours go from 1 to ${scale.most}`}
            style={styles.key}>
            <Text style={styles.text}>{colored}</Text>
            <View style={styles.ramp}>
              {scale.steps.map((least, step) => {
                const {fill, ink} = heatColor(palette, scale, step);
                return (
                  <View key={least} style={[styles.step, {backgroundColor: fill}]}>
                    <Text style={[styles.mark, {color: ink}]}>{heatStepLabel(scale, step)}</Text>
                  </View>
                );
              })}
            </View>
          </View>
        )}
        {ends.some(items.isSupplied) && (
          <Swatch color={palette.supplied} label="Byproducts" />
        )}
        {bubbles && (
          <BubbleKeys
            made={makes ? 'Crafted' : 'Opened'}
            chooses={makes ? 'Set recipe' : 'Choose a use'}
          />
        )}
      </View>
      <Text style={styles.text}>
        {index.recipes.toLocaleString()} {index.recipes === 1 ? 'recipe' : 'recipes'}
        {' · '}
        {index.items.length.toLocaleString()} different items
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  legend: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 16,
    rowGap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  keys: {
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: 14,
    rowGap: 5,
  },
  key: {flexDirection: 'row', alignItems: 'center', gap: 7},
  ramp: {flexDirection: 'row', gap: 2},
  step: {
    minWidth: 31,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderRadius: 4,
  },
  swatch: {
    width: 18,
    height: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 4,
  },
  bubble: {
    width: 16,
    height: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
  },
  full: {backgroundColor: theme.textDim},
  ring: {borderWidth: 2.5, borderColor: theme.textDim, backgroundColor: theme.panel},
  badge: {backgroundColor: theme.accent},
  plus: {color: theme.bg, fontSize: 13, lineHeight: 15, fontWeight: '800'},
  mark: {fontSize: 10, fontWeight: '700'},
  text: {color: theme.textDim, fontSize: 11},
});
