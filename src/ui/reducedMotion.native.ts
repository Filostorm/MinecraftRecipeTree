import {useEffect, useState} from 'react';
import {AccessibilityInfo} from 'react-native';

/** Whether someone asked their system for less movement on the screen. */
export function useReducedMotion(): boolean {
  const [isReduced, setIsReduced] = useState(false);
  useEffect(() => {
    let isCurrent = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then(reduced => {
        if (isCurrent) setIsReduced(reduced);
      })
      .catch(error => console.warn('The reduced motion setting could not be read.', error));
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', setIsReduced);
    return () => {
      isCurrent = false;
      listener.remove();
    };
  }, []);
  return isReduced;
}
