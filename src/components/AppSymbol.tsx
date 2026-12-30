import React from 'react';
import {SymbolView, type SymbolViewProps} from 'expo-symbols';
import {theme} from '../theme';
import type {materialIconPaths} from './materialIconPaths';

export const appSymbols = {
  items: {ios: 'square.grid.2x2', android: 'grid_view', web: 'grid_view'},
  graph: {ios: 'point.3.connected.trianglepath.dotted', android: 'account_tree', web: 'account_tree'},
  resources: {ios: 'checklist', android: 'checklist', web: 'checklist'},
  mobs: {ios: 'pawprint', android: 'pets', web: 'pets'},
  account: {ios: 'person', android: 'person', web: 'person'},
  settings: {ios: 'gearshape', android: 'settings', web: 'settings'},
  graphSettings: {ios: 'slider.horizontal.3', android: 'tune', web: 'tune'},
  info: {ios: 'info.circle', android: 'info', web: 'info'},
  close: {ios: 'xmark', android: 'close', web: 'close'},
  check: {ios: 'checkmark', android: 'check', web: 'check'},
  minus: {ios: 'minus', android: 'remove', web: 'remove'},
  map: {ios: 'circle.hexagongrid', android: 'bubble_chart', web: 'bubble_chart'},
  previous: {ios: 'chevron.left', android: 'chevron_left', web: 'chevron_left'},
  next: {ios: 'chevron.right', android: 'chevron_right', web: 'chevron_right'},
} as const satisfies Record<keyof typeof materialIconPaths, SymbolViewProps['name']>;

export function AppIcon({name, size = 22, color = theme.textDim}: {
  name: keyof typeof appSymbols;
  size?: number;
  color?: string;
}) {
  return <SymbolView name={appSymbols[name]} size={size} tintColor={color} style={{width: size, height: size}} />;
}
