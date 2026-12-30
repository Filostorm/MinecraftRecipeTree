import assert from 'node:assert/strict';
import test from 'node:test';
import {makeRoot} from './model.ts';
import {manualRetentionOverrideKey} from './manualRetentionOverrides.ts';
import {attachDrop, attachRecipe} from './recipeExpansion.ts';
import {resourceIdentity} from './resourceIdentity.ts';

const item = (id, name) => [`item|${id}`, {k: `item|${id}`, id, n: name, t: 'item'}];
const itemsByKey = new Map([
  item('minecraft:bucket', 'Bucket'),
  item('minecraft:water_bucket', 'Water Bucket'),
  item('forestry:capsule', 'Capsule'),
]);
const context = {
  categories: [{id: 'crafting', title: 'Crafting', dir: 'recipes/crafting', count: 1, catalysts: []}],
  itemsByKey,
  direction: 'inputs',
  catalysts: new Set(),
  retentionOverrides: {},
};
const pickaxe = {
  id: 'minecraft:iron_pickaxe',
  in: [
    [['item|minecraft:iron_ingot', 3]],
    [['item|minecraft:oak_planks', 1], ['item|minecraft:birch_planks', 1]],
  ],
  cat: [[['item|minecraft:crafting_table', 1]]],
  out: [[['item|minecraft:iron_pickaxe', 1]], [['item|minecraft:scrap', 2]]],
};
const silence = t => {
  t.mock.method(console, 'error', () => {});
  t.mock.method(console, 'info', () => {});
};

test('gives an item one child for each thing its recipe involves', () => {
  const root = makeRoot('item|minecraft:iron_pickaxe');
  assert.equal(attachRecipe(root, {ref: [0, 7]}, pickaxe, context), null);
  assert.equal(root.amount, 1);
  assert.deepEqual(
    {...root.source, inputs: undefined, recipe: undefined},
    {
      id: 'root.s',
      kind: 'recipe',
      ref: [0, 7],
      recipe: undefined,
      dir: 'recipes/crafting',
      catTitle: 'Crafting',
      direction: 'inputs',
      ingredientSelections: undefined,
      allowFluidTransfer: undefined,
      inputs: undefined,
    },
  );
  const [ingots, planks, table] = root.source.inputs;
  assert.deepEqual([ingots.id, ingots.key, ingots.amount], ['root.s.0', 'item|minecraft:iron_ingot', 3]);
  assert.equal(planks.variantCount, 2);
  assert.deepEqual(ingots.ancestors, ['item|minecraft:iron_pickaxe']);
  assert.deepEqual([ingots.nonConsumed, ingots.retentionMode], [false, undefined]);
  assert.deepEqual([table.nonConsumed, table.retentionMode], [true, 'reusable']);

  // A child that needs the item again is marked, so the branch ends there.
  const scrap = root.source.inputs[0];
  attachRecipe(
    scrap,
    {ref: [0, 8]},
    {in: [[['item|minecraft:iron_pickaxe', 1]], [['item|minecraft:iron_ingot', 1]], [['item|a', 1]]], out: []},
    context,
  );
  assert.deepEqual(scrap.source.inputs.map(({cyclic}) => cyclic), [true, true, false]);
  assert.equal(scrap.amount, 3);
});

test('reads a recipe the other way round when following what an item is used for', t => {
  silence(t);
  const outputs = {...context, direction: 'outputs'};
  const ingot = makeRoot('item|minecraft:birch_planks');
  assert.equal(attachRecipe(ingot, {ref: [0, 7]}, pickaxe, outputs), null);
  assert.equal(ingot.amount, 1);
  assert.deepEqual(ingot.source.inputs.map(({key, amount}) => [key, amount]), [
    ['item|minecraft:iron_pickaxe', 1],
    ['item|minecraft:scrap', 2],
  ]);
  assert.equal(attachRecipe(makeRoot('item|other'), {ref: [0, 7]}, pickaxe, outputs), 'unrelated');
  assert.equal(attachRecipe(makeRoot('item|other'), {ref: [0, 7]}, pickaxe, context), 'unrelated');
});

test('keeps the chosen ingredient and what the user calls a tool', () => {
  const ref = [0, 7];
  const chosen = {'item|minecraft:oak_planks': 'item|minecraft:birch_planks'};
  const attach = overrides => {
    const root = makeRoot('item|minecraft:iron_pickaxe');
    attachRecipe(root, {ref, ingredientSelections: chosen}, pickaxe, {...context, ...overrides});
    return root.source.inputs;
  };
  const [ingots, planks, table] = attach({});
  assert.deepEqual([planks.key, planks.selectionKey], [
    'item|minecraft:birch_planks',
    'item|minecraft:oak_planks',
  ]);

  const [toolIngots] = attach({catalysts: new Set([resourceIdentity(ingots)])});
  assert.deepEqual([toolIngots.nonConsumed, toolIngots.retentionMode], [true, 'reusable']);
  const usedTable = attach({catalysts: new Set([`!${resourceIdentity(table)}`])})[2];
  assert.deepEqual([usedTable.nonConsumed, usedTable.retentionMode], [false, undefined]);
  const [everywhere] = attach({
    retentionOverrides: {[manualRetentionOverrideKey(ref, ingots.key)]: true},
  });
  assert.equal(everywhere.nonConsumed, true);
});

test('leaves the item alone when a recipe cannot be shown', t => {
  silence(t);
  const root = makeRoot('item|minecraft:water_bucket');
  const fill = {
    in: [[['item|minecraft:bucket', 1]], [['fluid|minecraft:water', 1000]]],
    out: [[['item|minecraft:water_bucket', 1]]],
  };
  const capsule = {
    in: [[['fluid|minecraft:water', 1000]]],
    out: [[['item|forestry:capsule', 1]]],
  };
  const refusals = [
    attachRecipe(root, {ref: [0, 0]}, undefined, context),
    attachRecipe(root, {ref: [5, 0]}, pickaxe, context),
    attachRecipe(root, {ref: [0, 0]}, {err: 'broken'}, context),
    attachRecipe(root, {ref: [0, 0]}, capsule, context),
    attachRecipe(root, {ref: [0, 0]}, fill, context),
  ];
  assert.deepEqual(refusals, ['unavailable', 'unavailable', 'unavailable', 'hidden', 'hidden']);
  assert.equal(root.source, undefined);
  assert.equal(attachRecipe(root, {ref: [0, 0], allowFluidTransfer: true}, fill, context), null);
  assert.equal(root.source.allowFluidTransfer, true);
});

test('mobs and blocks end a branch', () => {
  const node = {...makeRoot('item|a'), deferredRecipeExpansion: {ref: [0, 0]}};
  const stat = {k: 'item|a', c: 1, min: 1, max: 1, avg: 1};
  attachDrop(node, {t: 'mob', mob: {id: 'minecraft:cow'}, stat});
  assert.deepEqual(node.source, {
    id: 'root.s',
    kind: 'mob',
    mob: {id: 'minecraft:cow'},
    stat,
    inputs: [],
  });
  assert.equal(node.deferredRecipeExpansion, undefined);
  attachDrop(node, {t: 'block', blockKey: 'block|ore', stat});
  assert.equal(node.source.blockKey, 'block|ore');
});
