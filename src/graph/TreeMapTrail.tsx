import React, {useRef} from 'react';
import {Platform, Pressable, ScrollView, StyleSheet, Text} from 'react-native';
import {ItemIcon} from '../components/ItemIcon';
import {theme} from '../theme';
import {controlState} from '../ui/controlState';
import type {ItemTreeNode} from './model';

/** How much of the item before it stays in view next to the one the map shows. */
const PEEK = 56;

/**
 * The way from the tree's own item to the one that fills the map. What comes after that are the
 * steps the map runs through without drawing them: each is made almost entirely from the next.
 */
export function TreeMapTrail({
  trail,
  runsThrough,
  nameOf,
  onGoTo,
  onChoose,
}: {
  trail: readonly ItemTreeNode[];
  runsThrough: readonly ItemTreeNode[];
  nameOf: (node: ItemTreeNode) => string;
  onGoTo: (node: ItemTreeNode) => void;
  onChoose: (node: ItemTreeNode) => void;
}) {
  const scrollRef = useRef<ScrollView>(null);
  const shown = trail[trail.length - 1];
  return (
    <ScrollView
      ref={scrollRef}
      horizontal
      showsHorizontalScrollIndicator={false}
      accessibilityLabel="Where you are in the tree"
      style={styles.trail}
      contentContainerStyle={styles.steps}>
      {[...trail, ...runsThrough].map((node, position) => (
        <Pressable
          key={node.id}
          accessibilityRole="button"
          accessibilityLabel={nameOf(node)}
          {...controlState({selected: node === shown})}
          style={styles.step}
          onLayout={
            node === shown
              ? event =>
                  scrollRef.current?.scrollTo({
                    x: Math.max(0, event.nativeEvent.layout.x - PEEK),
                    animated: false,
                  })
              : undefined
          }
          onPress={() => (position < trail.length - 1 ? onGoTo(node) : onChoose(node))}>
          {position > 0 && <Text style={styles.arrow}>›</Text>}
          <ItemIcon itemKey={node.key} size={16} />
          <Text style={[styles.name, node === shown && styles.shown]} numberOfLines={1}>
            {nameOf(node)}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  trail: {flex: 1, minWidth: 0},
  steps: {alignItems: 'center'},
  step: {
    maxWidth: 240,
    minHeight: Platform.OS === 'web' ? 36 : 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingRight: 6,
  },
  arrow: {color: theme.textDim, fontSize: 14},
  name: {flexShrink: 1, color: theme.textDim, fontSize: 13},
  shown: {color: theme.text, fontWeight: '700'},
});
