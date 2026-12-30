import React from 'react';
import {Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {theme} from '../theme';

const TOUCH_SIZE = Platform.OS === 'web' ? 30 : 44;

/** What the tree has to tell, one under the other so that no message covers another. */
export function TreeNotices({children, style}: {children: React.ReactNode; style?: object}) {
  return (
    <View pointerEvents="box-none" style={[styles.stack, style]}>
      {children}
    </View>
  );
}

export function TreeNotice({
  text,
  warning = false,
  action,
  onDismiss,
}: {
  text: string;
  warning?: boolean;
  action?: {label: string; onPress: () => void};
  onDismiss?: () => void;
}) {
  return (
    <View
      accessibilityRole={warning ? 'alert' : undefined}
      accessibilityLiveRegion="polite"
      style={[styles.notice, warning && styles.warning]}>
      <Text style={styles.text}>{text}</Text>
      {action && (
        <TouchableOpacity accessibilityRole="button" style={styles.action} onPress={action.onPress}>
          <Text style={styles.actionText}>{action.label}</Text>
        </TouchableOpacity>
      )}
      {onDismiss && (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Dismiss message"
          style={styles.dismiss}
          onPress={onDismiss}>
          <Text style={styles.dismissText}>✕</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {position: 'absolute', zIndex: 30, alignItems: 'flex-start', gap: 8},
  notice: {
    maxWidth: '100%',
    minHeight: TOUCH_SIZE + 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingLeft: 12,
    paddingRight: 5,
    paddingVertical: 5,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panel,
  },
  warning: {borderColor: theme.warn},
  text: {flexShrink: 1, paddingRight: 4, color: theme.text, fontSize: 12, lineHeight: 17},
  action: {
    minHeight: TOUCH_SIZE,
    justifyContent: 'center',
    paddingHorizontal: 11,
    borderRadius: 7,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panelAlt,
  },
  actionText: {color: theme.text, fontSize: 12, fontWeight: '700'},
  dismiss: {
    width: TOUCH_SIZE,
    height: TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismissText: {color: theme.textDim, fontSize: 13, fontWeight: '700'},
});
