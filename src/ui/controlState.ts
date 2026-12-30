import {Platform, type AccessibilityState} from 'react-native';

/**
 * Tells a screen reader what state a button is in. The web gets it from the aria- attributes, as
 * react-native-web does not pass accessibilityState on.
 */
export function controlState(state: AccessibilityState): object {
  if (Platform.OS !== 'web') return {accessibilityState: state};
  return {
    // A button that stays on is pressed. "Selected" is for tabs and the options of a list box.
    'aria-pressed': state.selected,
    'aria-checked': state.checked,
    'aria-expanded': state.expanded,
    'aria-disabled': state.disabled,
  };
}
