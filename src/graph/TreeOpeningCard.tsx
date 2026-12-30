import React, {useEffect, useRef, useState} from 'react';
import {Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {signalTarget} from '../analytics/signal';
import {ItemIcon} from '../components/ItemIcon';
import {theme} from '../theme';
import {
  prepareTree,
  type PreparedTree,
  type TreeOpeningPack,
  type TreeToOpen,
} from './treeOpening';
import type {RecipeProgress} from './treeRecipes';

/** Most trees open faster than this, and a card that only flashes by is worse than none. */
const CARD_DELAY_MS = 250;
const PROGRESS_INTERVAL_MS = 100;

/**
 * Covers the tree while its recipes are fetched, and asks what to do when some cannot be.
 *
 * The wait lives here rather than in the screen, so progress redraws only this card and closing
 * the tree ends it.
 */
export function TreeOpeningCard({
  opened,
  pack,
  itemKey,
  itemName,
  interfaceZoom,
  onReady,
  onClose,
}: {
  opened: TreeToOpen;
  pack: TreeOpeningPack;
  itemKey: string;
  itemName: string;
  interfaceZoom: number;
  /** Shows the tree. Nothing of it is visible, or saved, before this. */
  onReady: (prepared: PreparedTree) => void;
  onClose: () => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [progress, setProgress] = useState<RecipeProgress>({loaded: 0, total: 0});
  const [problem, setProblem] = useState<PreparedTree | 'failed' | null>(null);
  const [cardVisible, setCardVisible] = useState(false);

  const show = (prepared: PreparedTree) => {
    try {
      onReady(prepared);
    } catch (error) {
      console.error('A loaded recipe tree could not be built.', error);
      setProblem('failed');
    }
  };
  // The newest versions, so that a redraw of the screen does not start the wait over.
  const latest = useRef({pack, show});
  latest.current = {pack, show};

  useEffect(() => {
    let current = true;
    let shownAt = 0;
    setProblem(null);
    prepareTree(opened, latest.current.pack, next => {
      const now = Date.now();
      const due = now - shownAt >= PROGRESS_INTERVAL_MS || next.loaded === next.total;
      if (!current || !due) return;
      shownAt = now;
      setProgress(next);
    })
      .then(prepared => {
        if (!current) return;
        if (prepared.unreachableCount > 0) setProblem(prepared);
        else latest.current.show(prepared);
      })
      .catch(error => {
        console.error('A recipe tree could not be loaded.', error);
        if (current) setProblem('failed');
      });
    return () => {
      current = false;
    };
  }, [attempt, opened]);

  useEffect(() => {
    const timer = setTimeout(() => setCardVisible(true), CARD_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  const {loaded, total} = progress;
  const percent = total === 0 ? 0 : Math.round((loaded / total) * 100);
  return (
    <View style={styles.cover} accessibilityViewIsModal>
      {(cardVisible || problem) && (
        <View style={[styles.card, cardScale(interfaceZoom)]}>
          <View style={styles.heading}>
            <View style={styles.iconTile}>
              <ItemIcon itemKey={itemKey} size={32} />
            </View>
            <View style={styles.headingText}>
              <Text style={styles.itemName} numberOfLines={2}>
                {itemName}
              </Text>
              <Text style={styles.status}>
                {opened.kind === 'saved' ? 'Reopening your tree' : 'Opening tree'}
              </Text>
            </View>
          </View>
          {problem ? (
            <OpeningProblem
              problem={problem}
              savedHere={opened.kind === 'saved'}
              onRetry={() => setAttempt(previous => previous + 1)}
              onOpenAnyway={show}
              onClose={onClose}
            />
          ) : (
            <View>
              <View
                accessibilityRole="progressbar"
                accessibilityLabel={`Opening the ${itemName} tree`}
                accessibilityValue={{min: 0, max: 100, now: percent}}
                style={styles.track}>
                <View style={[styles.fill, {width: `${percent}%`}]} />
              </View>
              <Text style={styles.count}>
                {total === 0 ? 'Getting ready…' : `${formatCount(loaded)} of ${countOfRecipes(total)}`}
              </Text>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

function OpeningProblem({
  problem,
  savedHere,
  onRetry,
  onOpenAnyway,
  onClose,
}: {
  problem: PreparedTree | 'failed';
  savedHere: boolean;
  onRetry: () => void;
  onOpenAnyway: (prepared: PreparedTree) => void;
  onClose: () => void;
}) {
  const [title, text] =
    problem === 'failed'
      ? ['This tree could not be opened', 'Try again, or close it to work on another one.']
      : [
          `${countOfRecipes(problem.unreachableCount)} didn’t load`,
          `${savedHere ? 'Your saved tree is safe. ' : ''}Check your connection and try again. ` +
            'Opening the tree without them removes their branches from it.',
        ];
  return (
    <View accessibilityRole="alert">
      <Text style={styles.problemTitle}>{title}</Text>
      <Text style={styles.problemText}>{text}</Text>
      <View style={styles.actions}>
        <TouchableOpacity
          {...signalTarget('graph.opening.retry')}
          accessibilityRole="button"
          style={[styles.action, styles.primaryAction]}
          onPress={onRetry}>
          <Text style={[styles.actionText, styles.primaryActionText]}>Try again</Text>
        </TouchableOpacity>
        <TouchableOpacity
          {...signalTarget(
            problem === 'failed' ? 'graph.opening.close' : 'graph.opening.open-anyway',
          )}
          accessibilityRole="button"
          style={styles.action}
          onPress={problem === 'failed' ? onClose : () => onOpenAnyway(problem)}>
          <Text style={styles.actionText}>
            {problem === 'failed' ? 'Close tree' : 'Open without them'}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

function formatCount(value: number): string {
  return value.toLocaleString('en-US');
}

function countOfRecipes(value: number): string {
  return `${formatCount(value)} ${value === 1 ? 'recipe' : 'recipes'}`;
}

function cardScale(interfaceZoom: number): object {
  return Platform.OS === 'web'
    ? {zoom: interfaceZoom}
    : {transform: [{scale: interfaceZoom}], maxWidth: 380 / Math.max(1, interfaceZoom)};
}

const styles = StyleSheet.create({
  cover: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 60,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    backgroundColor: theme.bg,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    padding: 18,
    gap: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panel,
  },
  heading: {flexDirection: 'row', alignItems: 'center', gap: 12},
  iconTile: {
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.panelAlt,
  },
  headingText: {flex: 1, gap: 2},
  itemName: {color: theme.text, fontSize: 16, fontWeight: '700', lineHeight: 20},
  status: {color: theme.textDim, fontSize: 12, lineHeight: 16},
  track: {
    height: 6,
    borderRadius: 3,
    overflow: 'hidden',
    backgroundColor: theme.panelAlt,
  },
  fill: {height: '100%', borderRadius: 3, backgroundColor: theme.accent},
  count: {
    color: theme.textDim,
    fontSize: 12,
    lineHeight: 16,
    marginTop: 8,
    // Keeps the line still while the digits change.
    fontVariant: ['tabular-nums'],
  },
  problemTitle: {color: theme.warn, fontSize: 14, fontWeight: '700', lineHeight: 19},
  problemText: {color: theme.text, fontSize: 13, lineHeight: 19, marginTop: 4},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14},
  action: {
    minHeight: 44,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 9,
    borderWidth: 1,
    borderColor: theme.borderLight,
    backgroundColor: theme.panelAlt,
  },
  primaryAction: {borderColor: theme.accent, backgroundColor: theme.accent},
  actionText: {color: theme.text, fontSize: 13, fontWeight: '700'},
  primaryActionText: {color: theme.bg},
});
