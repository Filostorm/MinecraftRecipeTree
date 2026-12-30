import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {portableRecipeKey, portableRecipeNames, selectionsInRecipeName} from '../graph/portableTree.ts';
import {ASPECT_SOURCE_CATEGORY, applyAspectSources, isAspectSource, withAspectSource} from './aspectSources.ts';
import {applyIngredientSelections} from './ingredientAlternativeSelection.ts';
import {createRecipeLoader} from './recipeLoader.ts';

const CATEGORY = {
  id: ASPECT_SOURCE_CATEGORY,
  title: 'Aspect from ItemStack',
  dir: 'recipes/aspects',
  count: 1,
  catalysts: [],
};
const LUNA = 'custom_aspectlist|aspect:luna';
const item = name => `item|test:${name}`;
/** As ThaumicJEI lists it: every item with how much of the aspect it contains. */
const exported = {
  in: [[[item('moon'), 40]], [[item('pearl'), 27]], [[item('hoe'), 9, 'ore:toolHoe'], [item('iron_hoe'), 9, 'ore:toolHoe']]],
  cat: [[[item('ring'), 30]]],
  out: [[[LUNA, 1]]],
  retained: {[item('ring')]: {mode: 'reusable'}},
};

async function load(recipe) {
  const loader = createRecipeLoader({
    descriptor: {publicationId: 'a'.repeat(64), displayName: 'Pack', packVersion: '1', minecraftVersion: '1.12.2', slug: 'pack'},
    categories: [CATEGORY],
    itemsByKey: new Map(
      ['moon', 'pearl', 'hoe', 'iron_hoe', 'ring', 'pearl_b'].map(name => [
        item(name),
        {k: item(name), id: `test:${name}`, n: name.replace('_b', ''), m: 'test'},
      ]),
    ),
    structuredDataOnly: false,
    exportUrl: path => path,
    previews: null,
    fetchDocument: async () => ({value: [structuredClone(recipe)], bytes: 100}),
  });
  return loader.getRecipe([0, 0]);
}

test('one item is enough for an aspect, and the number on it is what it gives', async () => {
  const recipe = await load(exported);
  assert.deepEqual(recipe.in, [
    [[item('moon'), 1], [item('ring'), 1], [item('pearl'), 1], [item('hoe'), 1], [item('iron_hoe'), 1]],
  ]);
  assert.deepEqual(recipe.out, [[[LUNA, 40]]]);
  assert.equal(recipe.cat, undefined, 'an item that crafting gives back is used up here');
  assert.equal(recipe.retained, undefined);
});

test('another item gives another amount, and the loaded page is left alone', async () => {
  const recipe = await load(exported);
  const chosen = applyIngredientSelections(recipe, {[item('moon')]: item('pearl')});
  assert.equal(chosen.in[0][0][0], item('pearl'));
  assert.deepEqual(chosen.out, [[[LUNA, 27]]]);
  assert.deepEqual(recipe.out, [[[LUNA, 40]]]);
  const again = applyIngredientSelections(chosen, {[item('moon')]: item('ring')});
  assert.deepEqual(again.out, [[[LUNA, 30]]]);
  assert.deepEqual(withAspectSource(again, item('moon')), recipe, 'and back again');
  assert.throws(() => applyIngredientSelections(recipe, {[item('moon')]: item('stone')}), /not a member/u);
  assert.equal(isAspectSource(recipe, 'toString'), false);
});

test('an item listed twice counts as the poorer of the two', () => {
  const page = {in: [[[item('bow'), 39]], [[item('pearl'), 27]], [[item('bow'), 22]]], out: exported.out};
  const recipe = applyAspectSources(page, CATEGORY);
  assert.deepEqual(recipe.aspectPage.yields, {[item('pearl')]: 27, [item('bow')]: 22});
});

test('only pages that list where an aspect comes from are changed', () => {
  assert.equal(applyAspectSources(exported, {id: 'THAUMCRAFT_ASPECT_COMPOUND'}).in, exported.in);
  for (const odd of [{err: true}, {in: [], out: exported.out}, {...exported, out: [...exported.out, ...exported.out]}]) {
    assert.equal(applyAspectSources(odd, CATEGORY), odd);
  }
});

test('a page keeps the name that saved, shared and synced trees know it by', async () => {
  const lookAlikes = {...exported, in: [...exported.in, [[item('pearl_b'), 5]], [[item('pearl'), 5]]]};
  // What a version without this correction made of the same page.
  const merged = [...exported.in, [[item('pearl_b'), 5], [item('pearl'), 5]]];
  const before = await portableRecipeKey(CATEGORY.id, {...lookAlikes, in: merged});
  const recipe = await load(lookAlikes);
  assert.equal(await portableRecipeKey(CATEGORY.id, recipe), before);
  const chosen = withAspectSource(recipe, item('pearl'));
  assert.equal(await portableRecipeKey(CATEGORY.id, chosen), before, 'whichever item is used');
});

test('understands the name the game gives to the item that was picked', async () => {
  const recipe = await load(exported);
  // RecipeTreeViewerBridge.aspectSourceKey: the picked item alone, at the number on the page.
  const field = text => `${text.length}:${text};`;
  const canonical =
    `recipe-tree-semantic-v1;${field(CATEGORY.id)}` +
    `${field('inputs')}1;1;${field(`${item('pearl')}\0${27}`)}${field('outputs')}1;1;${field(`${LUNA}\0${1}`)}`;
  const name = `${CATEGORY.id}|semantic-v1:${createHash('sha256').update(canonical).digest('hex')}`;
  assert.ok((await portableRecipeNames(CATEGORY.id, recipe)).includes(name));
  assert.deepEqual(await selectionsInRecipeName(CATEGORY.id, recipe, name), {[item('pearl')]: item('pearl')});
  const page = await portableRecipeKey(CATEGORY.id, recipe);
  assert.equal(await selectionsInRecipeName(CATEGORY.id, recipe, page), undefined);
});
