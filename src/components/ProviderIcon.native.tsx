import React from 'react';
import Svg, {Path} from 'react-native-svg';
import type {SignInProvider} from '../account/signInProviders';
import {DiscordIcon} from './DiscordIcon';
import {APPLE_ICON_PATHS, GOOGLE_ICON_PATHS} from './providerIconPaths';

export function ProviderIcon({provider, size = 18}: {provider: SignInProvider; size?: number}) {
  if (provider === 'discord') return <DiscordIcon size={size} />;
  const paths = provider === 'google' ? GOOGLE_ICON_PATHS : APPLE_ICON_PATHS;
  return (
    <Svg accessibilityElementsHidden importantForAccessibility="no-hide-descendants" width={size} height={size} viewBox="0 0 24 24">
      {paths.map(path => <Path key={path.d} {...path} />)}
    </Svg>
  );
}
