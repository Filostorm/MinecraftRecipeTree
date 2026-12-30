import assert from 'node:assert/strict';
import test from 'node:test';
import {UnknownRecipeError} from '../data/recipeLoader.ts';
import {serializeGraphSession} from './graphSession.ts';
import {makeRoot} from './model.ts';
import {buildPortableTree, parsePortableTree} from './portableTree.ts';
import {prepareTree} from './treeOpening.ts';

const item = name => `item|test:${name}`;
const categories = ['crafting', 'smelting'].map(id => ({
  id,
  title: id,
  dir: `recipes/${id}`,
  count: 3,
  catalysts: [],
}));
const recipe = (out, ...inputs) => ({
  id: `test:${out}`,
  in: inputs.map(name => [[item(name), 1]]),
  out: [[[item(out), 1]]],
});
const recipes = {
  '0:0': recipe('machine', 'gear', 'plate', 'hide'),
  '0:1': recipe('gear', 'ingot'),
  '0:2': recipe('plate', 'ingot'),
  '1:0': recipe('ingot', 'ore'),
};
const drops = {
  [item('ore')]: {t: 'block', blockKey: 'block|test:ore', stat: {}},
  [item('hide')]: {t: 'mob', mob: {id: 'test:cow', n: 'Cow'}, stat: {}},
};
const context = {
  categories,
  itemsByKey: new Map(),
  direction: 'inputs',
  catalysts: new Set(),
  retentionOverrides: {},
};
const crafted = (path, name, ref, extra = {}) => ({
  path,
  itemKey: item(name),
  source: {kind: 'recipe', ref},
  ...extra,
});
const saved = {
  version: 2,
  rootKey: item('machine'),
  buildId: 'build',
  direction: 'inputs',
  productionPlan: {amount: 64, windowSeconds: 1},
  selections: [
    crafted([], 'machine', [0, 0]),
    crafted([0], 'gear', [0, 1]),
    crafted([0, 0], 'ingot', [1, 0]),
    {path: [0, 0, 0], itemKey: item('ore'), source: {kind: 'block', blockKey: 'block|test:ore'}},
    crafted([1], 'plate', [0, 2], {collapsed: true}),
    crafted([1, 0], 'ingot', [1, 0], {deferred: true}),
    {path: [2], itemKey: item('hide'), source: {kind: 'mob', mobId: 'test:cow'}},
  ],
};
const shared = () =>
  parsePortableTree(
    JSON.stringify(
      buildPortableTree(
        saved,
        {slug: 'test', displayName: 'Test', minecraftVersion: '1.20.1', packVersion: '1'},
        new Map(
          saved.selections
            .filter(({source}) => source.kind === 'recipe')
            .map(({source}) => [
              source,
              {recipeKey: `${categories[source.ref[0]].id}|${recipes[source.ref.join(':')].id}`},
            ]),
        ),
      ),
    ),
  );

/** The pack above, except for the recipes that are gone or cannot be reached. */
function packWithout({gone = [], offline = []} = {}) {
  return {
    categories,
    async loadRecipe(ref) {
      const place = ref.join(':');
      if (offline.includes(place)) throw new Error('offline');
      if (gone.includes(place) || !recipes[place]) throw new UnknownRecipeError('No such recipe.');
      return recipes[place];
    },
    choicesFor: key => [
      ...Object.entries(recipes)
        .filter(([place, {out}]) => out[0][0][0] === key && !gone.includes(place))
        .map(([place]) => ({t: 'recipe', ref: place.split(':').map(Number)})),
      ...(drops[key] ? [drops[key]] : []),
    ],
  };
}
async function open(opened, pack = packWithout()) {
  const prepared = await prepareTree(opened, pack, () => {});
  const root = {...makeRoot(saved.rootKey), buildId: saved.buildId};
  return {...prepared, root, built: prepared.build(root, context)};
}
const silence = t => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'info', () => {});
};

test('a saved tree comes back exactly as it was', async () => {
  const {root, built, unreachableCount} = await open({kind: 'saved', tree: saved});
  assert.equal(unreachableCount, 0);
  assert.deepEqual(built, {restoredCount: 7, lostBranches: []});
  assert.deepEqual(serializeGraphSession(root, 'inputs'), saved);
});

test('a shared tree opens as the tree it was made from', async () => {
  const {root, built} = await open({kind: 'shared', tree: shared()});
  assert.deepEqual(built, {restoredCount: 7, lostBranches: []});
  const {collapsed: _folded, ...plate} = saved.selections[4];
  // Whether a branch is folded is not part of a shared tree.
  assert.deepEqual(serializeGraphSession(root, 'inputs'), {
    ...saved,
    selections: saved.selections.with(4, plate),
  });
});

test('names each lost branch once, with what hung below it', async t => {
  silence(t);
  const saying = async opened => {
    const {built} = await open(opened, packWithout({gone: ['0:1']}));
    return built;
  };
  const lost = {
    itemKey: item('gear'),
    trail: [item('machine')],
    reason: 'This recipe could not be loaded from the selected pack.',
    stepsBelow: 2,
  };
  assert.deepEqual(await saying({kind: 'saved', tree: saved}), {
    restoredCount: 4,
    lostBranches: [lost],
  });
  assert.deepEqual((await saying({kind: 'shared', tree: shared()})).lostBranches, [
    {
      ...lost,
      reason: 'This recipe was not found in the selected pack.',
      recipeKey: 'crafting|test:gear',
    },
  ]);
});

test('says how many recipes did not arrive before anything is built', async t => {
  silence(t);
  const pack = packWithout({offline: ['1:0', '0:2']});
  for (const opened of [{kind: 'saved', tree: saved}, {kind: 'shared', tree: shared()}]) {
    const {unreachableCount, built} = await open(opened, pack);
    assert.equal(unreachableCount, 2);
    assert.deepEqual(built.lostBranches.map(({itemKey}) => itemKey), [item('ingot'), item('plate')]);
  }
});
