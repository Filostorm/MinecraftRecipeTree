import React from 'react';
import {Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {AppIcon} from '../components/AppIcon';
import {DisclosureChevron} from '../components/DisclosureChevron';
import {theme} from '../theme';
import {controlState} from '../ui/controlState';

/** One button of the bar over the graph. */
export function GraphControlButton({
  label,
  icon,
  accessibilityLabel,
  metricsId,
  active = false,
  expanded,
  onPress,
}: {
  label: string;
  icon?: React.ComponentProps<typeof AppIcon>['name'];
  accessibilityLabel?: string;
  metricsId: string;
  active?: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      {...signalTarget(metricsId)}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      {...controlState({selected: active, expanded})}
      style={[controlStyles.ctrlBtn, active && controlStyles.ctrlBtnActive]}
      onPress={onPress}>
      <View style={controlStyles.ctrlBtnContent}>
        {icon && <AppIcon name={icon} size={18} color={active ? theme.accent : theme.text} />}
        <Text style={[controlStyles.ctrlBtnText, active && controlStyles.ctrlBtnTextActive]}>
          {label}
        </Text>
        {expanded !== undefined && (
          <DisclosureChevron
            expanded={expanded}
            color={active ? theme.accent : theme.text}
            size={13}
          />
        )}
      </View>
    </TouchableOpacity>
  );
}

export const controlStyles = StyleSheet.create({
  ctrlBtn: {
    backgroundColor: theme.panelAlt,
    borderColor: theme.border,
    borderWidth: 1,
    borderRadius: 8,
    // 44 on touch platforms is the documented minimum target; the web pointer keeps the denser
    // 36 so the bar does not grow on the surface that never had trouble hitting it.
    height: Platform.OS === 'web' ? 36 : 44,
    paddingHorizontal: 10,
    minWidth: Platform.OS === 'web' ? 40 : 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctrlBtnActive: {borderColor: theme.accent, backgroundColor: theme.accentPanel},
  ctrlBtnContent: {flexDirection: 'row', alignItems: 'center', gap: 4},
  ctrlBtnText: {color: theme.text, fontSize: 13},
  ctrlBtnTextActive: {color: theme.accent, fontWeight: '700'},
});
