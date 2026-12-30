import React, {memo} from 'react';
import {Animated, StyleSheet, Text, View, type ViewStyle} from 'react-native';
import type {ItemIconLoadFailure} from '../data/itemIconDiagnostics';
import {theme} from '../theme';
import {flatScale} from '../ui/flatScale';
import type {BubbleStart, DrawnBubble} from './bubbleScene';
import {insideOf, type Circle} from './bubbleStage';
import {MapPicture} from './MapPicture';
import type {MapText} from './treeMapLabels';
import type {BubbleLook} from './treeMapLook';

/** Below this radius a level in the bubble cannot be made out, so it is a shade instead. */
const ROOM_FOR_LEVEL = 9;
const RIPPLE = 16;

export interface BubbleDiscProps {
  bubble: DrawnBubble;
  /** The tree's own item, and the one that was chosen, each have a ring around them. */
  isGoal: boolean;
  isChosen: boolean;
  /** Runs from 0, where the bubble was, to 1. Only for one that moves, grows or leaves. */
  progress: Animated.Value | null;
  /** More is needed of it than before, which a ripple points out. */
  hasGrown?: boolean;
  isLeaving?: boolean;
  onPictureFailure(failure: ItemIconLoadFailure): void;
}

/** One bubble of the map as a view, which the phone can move about by itself. */
export const BubbleDisc = memo(function BubbleDisc({
  bubble: {circle, look, content, badge, start},
  isGoal,
  isChosen,
  progress,
  hasGrown = false,
  isLeaving = false,
  onPictureFailure,
}: BubbleDiscProps) {
  const {x, y, radius} = circle;
  const ring = look.open < 1 ? radius - insideOf(radius) : 0;
  /** From the corner that what lies in the bubble is placed from to its middle. */
  const middle = radius - ring;
  const ink = look.open < 1 ? theme.text : look.ink;
  const text = (part: MapText, shown: string, weight: '500' | '700', slack = 0) => (
    <Text
      allowFontScaling={false}
      numberOfLines={1}
      style={[
        styles.text,
        {
          left: middle + part.x - slack / 2,
          top: middle + part.y,
          width: part.w + slack,
          fontSize: part.size,
          lineHeight: part.h,
          fontWeight: weight,
          color: ink,
        },
      ]}>
      {shown}
    </Text>
  );
  const motion = progress && (isLeaving ? shrinking(progress) : start && comingFrom(start, progress));
  return (
    <Animated.View
      style={[
        styles.disc,
        {
          left: x - radius,
          top: y - radius,
          width: radius * 2,
          height: radius * 2,
          borderRadius: radius,
          borderWidth: ring,
          borderColor: look.fill,
        },
        fillOf(look, radius),
        motion,
      ]}>
      {isGoal && <Ring radius={radius} inset={ring} color={theme.accent} width={3} apart={1} />}
      {isChosen && <Ring radius={radius} inset={ring} color={theme.text} width={2.5} apart={2.5} />}
      {hasGrown && progress && (
        <Animated.View style={[StyleSheet.absoluteFill, rippling(progress, radius)]}>
          <Ring radius={radius} inset={ring} color={theme.accent} width={2.5} apart={2} />
        </Animated.View>
      )}
      {content.icon && (
        <MapPicture
          look={look}
          at={{...content.icon, x: middle + content.icon.x, y: middle + content.icon.y}}
          onFailure={onPictureFailure}
        />
      )}
      {/* A number is measured by its number of characters, and must never be cut short. */}
      {content.value && text(content.value, look.value, '700', content.value.size)}
      {content.name && text(content.name, look.name, '500')}
      {badge && <Badge at={{...badge, x: middle + badge.x, y: middle + badge.y}} />}
    </Animated.View>
  );
});

/** What is crafted is a ring in its colour, filled up to how much of it there still is to get. */
function fillOf({fill, open}: BubbleLook, radius: number): ViewStyle {
  if (open === 1) return {backgroundColor: fill};
  if (open === 0) return {backgroundColor: theme.panel};
  if (radius < ROOM_FOR_LEVEL) return {backgroundColor: `${fill}${asHex(0.6 * open)}`};
  const level = `${Math.round(open * 1000) / 10}%`;
  return {
    backgroundColor: theme.panel,
    experimental_backgroundImage: [
      {
        type: 'linear-gradient',
        direction: 'to top',
        colorStops: [
          {color: `${fill}99`, positions: [level]},
          {color: `${fill}00`, positions: [level]},
        ],
      },
    ],
  };
}

const asHex = (share: number) => Math.round(share * 255).toString(16).padStart(2, '0');

function Ring({
  radius,
  inset,
  color,
  width,
  apart,
}: {
  radius: number;
  inset: number;
  color: string;
  width: number;
  apart: number;
}) {
  const reach = radius + apart + width / 2;
  const offset = radius - inset - reach;
  return (
    <View
      style={{
        position: 'absolute',
        left: offset,
        top: offset,
        width: reach * 2,
        height: reach * 2,
        borderRadius: reach,
        borderWidth: width,
        borderColor: color,
      }}
    />
  );
}

/** A plus, which says that a tap gives the item a recipe. */
function Badge({at: {x, y, radius}}: {at: Circle}) {
  const stroke = Math.max(1.5, radius * 0.24);
  const bar = {position: 'absolute', backgroundColor: theme.bg} as const;
  return (
    <View
      style={{
        position: 'absolute',
        left: x - radius,
        top: y - radius,
        width: radius * 2,
        height: radius * 2,
        borderRadius: radius,
        backgroundColor: theme.accent,
      }}>
      <View style={[bar, {left: radius / 2, top: radius - stroke / 2, width: radius, height: stroke}]} />
      <View style={[bar, {left: radius - stroke / 2, top: radius / 2, width: stroke, height: radius}]} />
    </View>
  );
}

const along = (progress: Animated.Value, from: number, to: number) =>
  progress.interpolate({inputRange: [0, 1], outputRange: [from, to]});

const comingFrom = ({x, y, scale}: BubbleStart, progress: Animated.Value) => ({
  transform: [
    {translateX: along(progress, x, 0)},
    {translateY: along(progress, y, 0)},
    ...flatScale(along(progress, scale, 1)),
  ],
});

const shrinking = (progress: Animated.Value) => ({
  transform: flatScale(along(progress, 1, 0.001)),
});

const rippling = (progress: Animated.Value, radius: number) => ({
  opacity: along(progress, 0.8, 0),
  transform: flatScale(along(progress, 1, 1 + RIPPLE / radius)),
});

const styles = StyleSheet.create({
  disc: {position: 'absolute'},
  text: {position: 'absolute', textAlign: 'center'},
});
