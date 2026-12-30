import assert from 'node:assert/strict';
import test from 'node:test';
import {ASPECT_SOURCE_CATEGORY, applyAspectSources, withAspectSource} from '../data/aspectSources.ts';
import {serializeGraphSession} from './graphSession.ts';
import {makeRoot} from './model.ts';
import {exportPortableTree, portableRecipe, portableRecipeKey} from './portableTree.ts';
import {attachRecipe, matchRootToRecipe} from './recipeExpansion.ts';
import {prepareTree} from './treeOpening.ts';
import {calculateTreeTotals} from './treeTotals.ts';

const item = name => `item|test:${name}`;
const LUNA = 'custom_aspectlist|aspect:luna';
const categories = [
  {id: 'crafting', title: 'Crafting', dir: 'recipes/crafting', count: 4, catalysts: []},
  {id: ASPECT_SOURCE_CATEGORY, title: 'Aspect from ItemStack', dir: 'recipes/aspects', count: 1, catalysts: []},
];
const page = {
  in: [[[item('moon'), 40]], [[item('pearl'), 27]], [[item('dust'), 3]]],
  out: [[[LUNA, 1]]],
};
const crafted = (out, amount, ...inputs) => ({id: `test:${out}`, in: inputs, out: [[[item(out), amount]]]});
const recipes = {
  '0:0': crafted('wand', 1, [[LUNA, 4096]]),
  '0:1': crafted('moon', 1, [[item('rock'), 9]]),
  '0:2': crafted('pearl', 1, [[item('shell'), 2]]),
  '0:3': crafted('dust', 1, [[item('rock'), 1]]),
  '1:0': applyAspectSources(page, categories[1]),
};
const refs = {[item('wand')]: '0:0', [item('moon')]: '0:1', [item('pearl')]: '0:2', [item('dust')]: '0:3', [LUNA]: '1:0'};
const pack = {
  categories,
  loadRecipe: async ref => recipes[ref.join(':')],
  choicesFor: key => (refs[key] ? [{t: 'recipe', ref: refs[key].split(':').map(Number)}] : []),
};
const context = direction => ({categories, itemsByKey: new Map(), direction, catalysts: new Set(), retentionOverrides: {}});
const step = (path, itemKey, extra = {}, source = {}) => ({
  path,
  itemKey,
  source: {kind: 'recipe', ref: refs[itemKey].split(':').map(Number), ...source},
  ...extra,
});
const saved = (...selections) => ({version: 2, rootKey: item('wand'), buildId: 'b', direction: 'inputs', selections});
async function open(tree, kind = 'saved') {
  const root = {...makeRoot(tree.rootKey), buildId: 'b'};
  const built = (await prepareTree({kind, tree}, pack, () => {})).build(root, context('inputs'));
  return {root, built, aspect: root.source.inputs[0]};
}
const inputs = root => Object.fromEntries(calculateTreeTotals(root).inputs.map(({key, amount}) => [key, amount]));

test('an aspect takes one kind of item, as many as it needs', async () => {
  const tree = saved(step([], item('wand')), step([0], LUNA));
  const {root, aspect} = await open(tree);
  assert.equal(aspect.source.inputs.length, 1);
  assert.deepEqual(inputs(root), {[item('moon')]: 103}, '4096 / 40, rounded up');

  const other = await open(saved(step([], item('wand')), step([0], LUNA, {}, {ingredientSelections: {[item('moon')]: item('pearl')}})));
  assert.deepEqual(inputs(other.root), {[item('pearl')]: 152}, 'the same count as in the game');
  assert.equal(other.aspect.source.inputs[0].alternatives.length, 3, 'any other can still be picked');
  assert.equal(other.aspect.source.inputs[0].selectionKey, item('moon'));
});

test('an older tree with several items keeps the first that is worked out', async t => {
  t.mock.method(console, 'warn', () => {});
  const {root, built, aspect} = await open(
    saved(
      step([], item('wand')),
      step([0], LUNA),
      step([0, 0], item('moon'), {deferred: true}),
      step([0, 1], item('pearl')),
      step([0, 2], item('dust')),
    ),
  );
  assert.deepEqual(aspect.source.inputs.map(({key}) => key), [item('pearl')]);
  assert.deepEqual(inputs(root), {[item('shell')]: 304});
  assert.deepEqual(built.lostBranches.map(({itemKey, reason}) => [itemKey, reason]), [
    [item('moon'), 'One item is enough for an aspect, and this tree now uses another one.'],
    [item('dust'), 'One item is enough for an aspect, and this tree now uses another one.'],
  ]);

  const again = serializeGraphSession(root, 'inputs');
  const reopened = await open(again);
  assert.deepEqual(reopened.built.lostBranches, [], 'and says so only once');
  assert.deepEqual(serializeGraphSession(reopened.root, 'inputs'), again);
});

test('choices for several merged items of an older page do not keep it from opening', async () => {
  const several = {[item('moon')]: item('pearl'), [item('dust')]: item('dust')};
  const {root, built} = await open(saved(step([], item('wand')), step([0], LUNA, {}, {ingredientSelections: several})));
  assert.deepEqual(built.lostBranches, []);
  assert.deepEqual(inputs(root), {[item('pearl')]: 152});
});

test('a tree from the game opens with the item that was picked there', async () => {
  const picked = await portableRecipeKey(ASPECT_SOURCE_CATEGORY, {in: [page.in[1]], out: page.out});
  const whole = await portableRecipeKey(ASPECT_SOURCE_CATEGORY, page);
  const from = recipeKey => ({
    rootKey: item('wand'),
    direction: 'inputs',
    selections: [
      {path: [], itemKey: item('wand'), source: {kind: 'recipe', recipeKey: 'crafting|test:wand'}},
      {path: [0], itemKey: LUNA, source: {kind: 'recipe', recipeKey}},
    ],
  });
  const game = await open(from(picked), 'shared');
  assert.deepEqual(game.built.lostBranches, []);
  assert.deepEqual(inputs(game.root), {[item('pearl')]: 152});
  assert.deepEqual(inputs((await open(from(whole), 'shared')).root), {[item('moon')]: 103});
});

test('a tree of what an item is used for shows what that item gives', () => {
  const root = makeRoot(item('dust'));
  assert.equal(attachRecipe(root, {ref: [1, 0]}, recipes['1:0'], context('outputs')), null);
  assert.equal(root.amount, 1);
  assert.deepEqual(root.source.inputs.map(({key, amount}) => [key, amount]), [[LUNA, 3]]);
});

test('a tree that starts with an aspect counts one item, whichever it is', () => {
  const root = makeRoot(LUNA);
  attachRecipe(root, {ref: [1, 0]}, recipes['1:0'], context('inputs'));
  assert.equal(root.amount, 40);
  matchRootToRecipe(root, withAspectSource(recipes['1:0'], item('dust')));
  assert.equal(root.amount, 3);
});

const descriptor = {slug: 'test', displayName: 'Test', minecraftVersion: '1.12.2', packVersion: '1', publicationId: 'p'};
const exported = session =>
  exportPortableTree(session, descriptor, {categories, getRecipes: async wanted => wanted.map(ref => recipes[ref.join(':')])});

test('a saved tree names an aspect the way the game names the item in use', async () => {
  for (const [selections, name] of [
    [undefined, 'moon'],
    [{[item('moon')]: item('pearl')}, 'pearl'],
    [{[item('pearl')]: item('pearl')}, 'pearl'],
  ]) {
    const {root} = await open(
      saved(step([], item('wand')), step([0], LUNA, {}, selections ? {ingredientSelections: selections} : {}), step([0, 0], item(name))),
    );
    const tree = await exported(serializeGraphSession(root, 'inputs'));
    const listed = page.in.find(([[key]]) => key === item(name));
    assert.deepEqual(tree.selections[1].source, {
      kind: 'recipe',
      ref: [1, 0],
      recipeKey: await portableRecipeKey(ASPECT_SOURCE_CATEGORY, {in: [listed], out: page.out}),
    });

    const again = await open(tree, 'shared');
    assert.deepEqual(again.built.lostBranches, []);
    assert.deepEqual(calculateTreeTotals(again.root).inputs, calculateTreeTotals(root).inputs);
    assert.equal(again.aspect.source.inputs[0].key, item(name));
    const {createdAt: _first, ...first} = tree;
    const {createdAt: _second, ...second} = await exported(serializeGraphSession(again.root, 'inputs'));
    assert.deepEqual(second, first, 'opening and saving it again changes nothing');
  }
});

test('a tree can be saved when its recipes have no id', async () => {
  const nameless = {in: [[[item('rock'), 9], [item('shell'), 9]]], out: [[[item('moon'), 1]]]};
  const source = {kind: 'recipe', ref: [0, 1], ingredientSelections: {[item('rock')]: item('shell')}};
  const session = {...saved(), rootKey: item('moon'), selections: [{path: [], itemKey: item('moon'), source}]};
  const write = recipe => exportPortableTree(session, descriptor, {categories, getRecipes: async () => [recipe]});
  assert.deepEqual((await write(nameless)).selections[0].source, {
    ...source,
    recipeKey: await portableRecipeKey('crafting', nameless),
  });
  await assert.rejects(write({in: nameless.in, out: []}), /no stable JEI identity/u);
});

test('a favorite aspect source is named like in a tree, and other choices are kept', async () => {
  const choice = {[item('moon')]: item('dust')};
  assert.deepEqual(await portableRecipe(ASPECT_SOURCE_CATEGORY, recipes['1:0'], choice), {
    recipeKey: await portableRecipeKey(ASPECT_SOURCE_CATEGORY, {in: [page.in[2]], out: page.out}),
  });
  assert.deepEqual(await portableRecipe('crafting', recipes['0:0'], choice), {
    recipeKey: 'crafting|test:wand',
    ingredientSelections: choice,
  });
});

test('writes the very name the mod expects', async () => {
  // ThaumicAspectSourceRecipeTest checks the same name against the mod's own code.
  const metallum = {
    in: [[['item|example:first', 500]], [['item|example:second', 142]]],
    out: [[['aspect|metallum', 1]]],
  };
  const recipe = applyAspectSources(metallum, categories[1]);
  const choice = {'item|example:first': 'item|example:second'};
  assert.deepEqual(await portableRecipe(ASPECT_SOURCE_CATEGORY, recipe, choice), {
    recipeKey: `${ASPECT_SOURCE_CATEGORY}|semantic-v1:6529756e3e0f558d9da0606948529412845ef7ed5b2f1f74d1a2e8a64ba51927`,
  });
});
