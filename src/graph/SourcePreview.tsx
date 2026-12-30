import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {formatDropStat} from '../components/DropList';
import {ItemIcon, pixelated} from '../components/ItemIcon';
import {MobSprite} from '../components/MobSprite';
import {MultiblockPreview} from '../components/MultiblockPreview';
import {ProjecteEmcPreview} from '../components/ProjecteEmcPreview';
import {ItemChip} from '../components/RecipeCard';
import {RecipePreviewImage} from '../components/RecipePreviewImage';
import {recipeImagePath, useData} from '../data/DataContext';
import {projecteEmcTransmutation} from '../data/projecteEmc';
import {slotSummary} from '../data/slotSummary';
import {theme} from '../theme';
import {materialInputSummary} from './direction';
import {
  SOURCE_EMC_PREVIEW_HEIGHT,
  SOURCE_EMC_PREVIEW_WIDTH,
  SOURCE_STRUCTURE_PREVIEW_WIDTH,
  recipeImageDisplay,
} from './layout';
import {isEmcTransmutationSource, type SourceTreeNode} from './model';
import {noSelect} from './nodeStyles';

/** Where an item comes from, as the game shows it: its JEI recipe, structure, mob or block. */
export function SourcePreview({
  source,
  name,
  animateMobs,
}: {
  source: SourceTreeNode;
  /** The item that is obtained. */
  name: string;
  animateMobs: boolean;
}) {
  const data = useData();
  const emcTransmutation =
    source.kind === 'recipe' && source.recipe
      ? projecteEmcTransmutation(source.recipe)
      : null;
  const showEmcRecipe = isEmcTransmutationSource(source);
  return (
    <>
      {source.kind === 'recipe' && source.recipe?.structure && (
        <MultiblockPreview
          compact
          structure={source.recipe.structure}
          availableWidth={SOURCE_STRUCTURE_PREVIEW_WIDTH}
        />
      )}
      {showEmcRecipe && source.recipe && (
        <View
          accessible
          accessibilityLabel={`${source.catTitle}: EMC converts into ${name}`}
          style={styles.emcRecipePreview}>
          <View style={styles.emcRecipeFlow}>
            {materialInputSummary(source.recipe).map(input => (
              <ItemChip
                key={`emc-input-${input.key}`}
                itemKey={input.key}
                amount={input.amount}
                variableAmount={input.variableAmount}
                variants={input.variants}
                tag={input.tag}
                probability={input.probability}
                probabilityRole="consume"
                interactive={false}
              />
            ))}
            <Text style={[styles.emcRecipeArrow, noSelect]}>→</Text>
            {slotSummary(source.recipe.out).map(output => (
              <ItemChip
                key={`emc-output-${output.key}`}
                itemKey={output.key}
                amount={output.amount}
                variableAmount={output.variableAmount}
                variants={output.variants}
                tag={output.tag}
                probability={output.probability}
                probabilityRole="produce"
                highlight
                interactive={false}
              />
            ))}
          </View>
        </View>
      )}
      {source.kind === 'recipe' &&
        !showEmcRecipe &&
        !source.recipe?.structure &&
        source.recipe?.img &&
        source.dir && (
          <RecipePreviewImage
            uri={data.imageUrl(recipeImagePath(source.dir, source.recipe.img))!}
            backgroundUri={
              source.recipe.bg
                ? data.imageUrl(recipeImagePath(source.dir, source.recipe.bg))
                : undefined
            }
            context={source.recipe.id ?? `${source.dir} graph recipe`}
            style={[
              {
                width: recipeImageDisplay(source.recipe).w,
                height: recipeImageDisplay(source.recipe).h,
                alignSelf: 'center' as const,
              },
              pixelated as object,
            ]}
            resizeMode="contain"
          />
        )}
      {source.kind === 'recipe' &&
        source.recipe &&
        !showEmcRecipe &&
        !source.recipe.structure &&
        emcTransmutation && (
          <ProjecteEmcPreview {...emcTransmutation} />
        )}
      {source.kind === 'recipe' &&
        source.recipe &&
        !source.recipe.structure &&
        !emcTransmutation &&
        (!source.recipe.img || !source.dir) && (
          <Text style={[styles.dropStat, noSelect]}>
            Structured recipe · layout preview unavailable
          </Text>
        )}
      {source.kind === 'mob' && source.mob && (
        <View style={styles.dropRow}>
          <MobSprite mob={source.mob} size={56} animate={animateMobs} />
          <View style={{flex: 1, marginLeft: 6}}>
            <Text style={[styles.dropName, noSelect]} numberOfLines={1}>
              {source.mob.n}
            </Text>
            {source.stat && (
              <Text style={[styles.dropStat, noSelect]}>{formatDropStat(source.stat)}</Text>
            )}
          </View>
        </View>
      )}
      {source.kind === 'block' && source.blockKey && (
        <View style={styles.dropRow}>
          <ItemIcon itemKey={source.blockKey} size={32} />
          <View style={{flex: 1, marginLeft: 8}}>
            <Text style={[styles.dropName, noSelect]} numberOfLines={1}>
              {data.itemsByKey.get(source.blockKey)?.n ?? source.blockKey}
            </Text>
            {source.stat && (
              <Text style={[styles.dropStat, noSelect]}>{formatDropStat(source.stat)}</Text>
            )}
          </View>
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  emcRecipePreview: {
    width: SOURCE_EMC_PREVIEW_WIDTH,
    height: SOURCE_EMC_PREVIEW_HEIGHT,
    alignSelf: 'center',
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 7,
    backgroundColor: theme.well,
  },
  emcRecipeFlow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  emcRecipeArrow: {color: theme.textDim, fontSize: 16, fontWeight: '700'},
  dropRow: {flexDirection: 'row', alignItems: 'center', flexGrow: 1, paddingHorizontal: 4},
  dropName: {color: theme.text, fontSize: 12},
  dropStat: {color: theme.textDim, fontSize: 10, marginTop: 2},
});
