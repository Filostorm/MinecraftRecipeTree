import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {theme} from '../theme';
import type {MapNote} from './treeMapLook';

const NOTE_WIDTH = 260;

/**
 * What the map says beside the pointer, or beside a bubble of that radius around it, on whichever
 * side there is room.
 */
export function MapNoteCard({
  note,
  at,
  radius = 0,
  room,
}: {
  note: MapNote;
  at: {x: number; y: number};
  radius?: number;
  room: {width: number; height: number};
}) {
  // The corner of the note goes where the circle is furthest from the corner of its box.
  const clear = radius * Math.SQRT1_2;
  return (
    <View
      pointerEvents="none"
      style={[
        styles.note,
        at.x + clear + NOTE_WIDTH + 24 > room.width
          ? {right: Math.max(4, room.width - at.x + clear + 12)}
          : {left: at.x + clear + 14},
        at.y > room.height * 0.6
          ? {bottom: Math.max(4, room.height - at.y + clear + 12)}
          : {top: at.y + clear + 16},
      ]}>
      <Text style={styles.value}>{note.value}</Text>
      <Text style={styles.name} numberOfLines={2}>
        {note.name}
      </Text>
      {note.details.map(detail => (
        <Text key={detail} style={styles.detail} numberOfLines={2}>
          {detail}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  note: {
    position: 'absolute',
    zIndex: 1,
    maxWidth: NOTE_WIDTH,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panel,
    ...({boxShadow: '0 6px 20px rgba(0, 0, 0, 0.35)'} as object),
  },
  value: {color: theme.text, fontSize: 15, fontWeight: '700'},
  name: {color: theme.text, fontSize: 12, marginTop: 1},
  detail: {color: theme.textDim, fontSize: 11, lineHeight: 15, marginTop: 3},
});
