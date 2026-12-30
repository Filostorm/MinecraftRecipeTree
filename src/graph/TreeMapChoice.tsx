import React from 'react';
import {Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {theme} from '../theme';
import {controlState} from '../ui/controlState';

/** A few options side by side, one of which is always on. */
export function MapChoice<Value extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly {value: Value; label: string}[];
  value: Value;
  onChange: (value: Value) => void;
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={styles.choice}>
      {options.map(option => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="radio"
            {...controlState({checked: active})}
            style={[styles.option, active && styles.active]}
            onPress={() => onChange(option.value)}>
            <Text style={[styles.text, active && styles.activeText]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  choice: {
    flexDirection: 'row',
    padding: 2,
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panelAlt,
  },
  option: {
    minHeight: Platform.OS === 'web' ? 28 : 36,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 7,
  },
  active: {backgroundColor: theme.accentPanel},
  text: {color: theme.textDim, fontSize: 12},
  activeText: {color: theme.accent, fontWeight: '700'},
});
