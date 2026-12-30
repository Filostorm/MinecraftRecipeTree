import React, {memo, useEffect, useRef, useState} from 'react';
import {Image, StyleSheet, Text, View} from 'react-native';
import {itemIconFallbackColor} from '../components/itemIconFallback';
import {
  ITEM_ICON_LOAD_TIMEOUT_MS,
  itemIconRetryDelayMs,
  shouldRetryItemIconLoad,
  type ItemIconFailureReason,
} from '../components/itemIconLoading';
import type {ItemIconLoadFailure} from '../data/itemIconDiagnostics';
import type {MapRect} from './treeMap';
import type {ItemLook} from './treeMapLook';

interface MapPictureProps {
  look: ItemLook;
  at: MapRect;
  onFailure(failure: ItemIconLoadFailure): void;
}

/** The picture of an item on a map in the app. There are hundreds, so it is no more than it takes. */
export const MapPicture = memo(
  function MapPicture({look, at, onFailure}: MapPictureProps) {
    const place = {left: at.x, top: at.y, width: at.w, height: at.h};
    if (look.icon === undefined) return <Letter look={look} place={place} side={at.w} />;
    // Another picture starts over, with none of the attempts at the one before.
    return (
      <LoadedPicture
        key={look.icon}
        uri={look.icon}
        look={look}
        place={place}
        side={at.w}
        onFailure={onFailure}
      />
    );
  },
  (one, other) =>
    one.look.icon === other.look.icon &&
    one.look.iconKey === other.look.iconKey &&
    one.look.name === other.look.name &&
    one.at.x === other.at.x &&
    one.at.y === other.at.y &&
    one.at.w === other.at.w,
);

type Place = Record<'left' | 'top' | 'width' | 'height', number>;

function LoadedPicture({
  uri,
  look,
  place,
  side,
  onFailure,
}: {uri: string; look: ItemLook; place: Place; side: number} & Pick<MapPictureProps, 'onFailure'>) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<'loading' | 'loaded' | 'failed'>('loading');
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const fail = (detail: unknown, reason: ItemIconFailureReason) => {
    clearTimeout(timer.current);
    const attemptsMade = attempt + 1;
    if (shouldRetryItemIconLoad(attemptsMade, reason)) {
      timer.current = setTimeout(() => setAttempt(attemptsMade), itemIconRetryDelayMs(attemptsMade));
      return;
    }
    onFailure({uri, itemKey: look.iconKey, label: look.name, detail});
    setState('failed');
  };
  const latestFail = useRef(fail);
  latestFail.current = fail;
  useEffect(() => {
    if (state !== 'loading') return undefined;
    timer.current = setTimeout(
      () => latestFail.current('The image load timed out without a response.', 'timeout'),
      ITEM_ICON_LOAD_TIMEOUT_MS,
    );
    return () => clearTimeout(timer.current);
  }, [attempt, state]);

  if (state === 'failed') return <Letter look={look} place={place} side={side} />;
  return (
    <Image
      key={attempt}
      source={{uri}}
      resizeMode="contain"
      fadeDuration={0}
      style={[styles.picture, place]}
      onLoad={() => setState('loaded')}
      onError={event => fail(event.nativeEvent.error, 'error')}
    />
  );
}

/** Stands in for a picture there is none of. */
function Letter({look, place, side}: {look: ItemLook; place: Place; side: number}) {
  return (
    <View
      style={[
        styles.picture,
        styles.letterBox,
        place,
        {borderRadius: side * 0.12, backgroundColor: itemIconFallbackColor(look.iconKey)},
      ]}>
      {side >= 12 && (
        <Text allowFontScaling={false} style={[styles.letter, {fontSize: side * 0.55}]}>
          {look.name.trim().charAt(0).toUpperCase() || '?'}
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  picture: {position: 'absolute'},
  letterBox: {alignItems: 'center', justifyContent: 'center'},
  letter: {color: '#ffffff', fontWeight: '700'},
});
