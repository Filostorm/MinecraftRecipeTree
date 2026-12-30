import React from 'react';
import type {SignInProvider} from '../account/signInProviders';
import {DiscordIcon} from './DiscordIcon';
import {APPLE_ICON_PATHS, GOOGLE_ICON_PATHS} from './providerIconPaths';

export function ProviderIcon({provider, size = 18}: {provider: SignInProvider; size?: number}) {
  if (provider === 'discord') return <DiscordIcon size={size} />;
  const paths = provider === 'google' ? GOOGLE_ICON_PATHS : APPLE_ICON_PATHS;
  return React.createElement(
    'svg',
    {'aria-hidden': true, fill: 'none', focusable: false, height: size, viewBox: '0 0 24 24', width: size},
    paths.map(path => React.createElement('path', {key: path.d, ...path})),
  );
}
