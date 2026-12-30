import assert from 'node:assert/strict';
import test from 'node:test';
import {recipeChildrenForDirection} from '../graph/direction.ts';
import {portableRecipeKey} from '../graph/portableTree.ts';
import {applyCompressorAmounts} from './compressorAmounts.ts';

const MEATBALLCRAFT = {
  publicationId: '6234e975aa2ae3c8651109533c09ef5cf67d4091d14e7cde4880ba3814f8637e',
};
const MADNESS_2 = {
  publicationId: '2bd0bebe754d3889d401083517249b722869b802b31adc208598fe3bb41e1109',
};
const NEUTRONIUM = {id: 'Avatitia.Compressor'};
const QUANTUM = {id: 'extendedcrafting:compressor'};
const copper = {
  in: [[['item|thermalfoundation:storage:0', 1, 'ore:blockCopper'], ['item|ic2:resource:5', 1, 'ore:blockCopper']]],
  out: [[['item|avaritia:singularity:5', 1]]],
};
const coal = {
  in: [[['item|minecraft:coal:0', 1, 'ore:itemCoal']], [['item|extendedcrafting:material:11', 1]]],
  out: [[['item|extendedcrafting:singularity:0', 1]]],
};

test('a singularity takes as much as its recipe says, whichever of the inputs is used', () => {
  const corrected = applyCompressorAmounts(copper, NEUTRONIUM, 3, MEATBALLCRAFT);
  assert.deepEqual(corrected.in, [
    [
      ['item|thermalfoundation:storage:0', 23_850, 'ore:blockCopper'],
      ['item|ic2:resource:5', 23_850, 'ore:blockCopper'],
    ],
  ]);
  assert.equal(copper.in[0][0][1], 1, 'the loaded recipe is left alone');
});

test('the Quantum Compressor gives its catalyst back, which stays the last ingredient', () => {
  const corrected = applyCompressorAmounts(coal, QUANTUM, 0, MEATBALLCRAFT);
  const children = recipeChildrenForDirection(corrected, 'inputs');
  assert.deepEqual(
    children.map(({key, amount, nonConsumed}) => [key, amount, nonConsumed]),
    [
      ['item|minecraft:coal:0', 5_056, false],
      ['item|extendedcrafting:material:11', 1, true],
    ],
  );
  assert.deepEqual(
    recipeChildrenForDirection(coal, 'inputs').map(({key}) => key),
    children.map(({key}) => key),
    'a saved tree finds its branches where they were',
  );
});

test('each recipe has its own amount', () => {
  const amountAt = (index, pack = MEATBALLCRAFT, category = QUANTUM) =>
    applyCompressorAmounts(coal, category, index, pack).in[0][0][1];
  assert.deepEqual(
    [33, 34, 38, 39, 40, 41, 42, 94, 101, 122, 133, 134, 250].map(index => amountAt(index)),
    [5_056, 200, 10_000, 5_056, 20_224, 2_048, 4_096, 4_096, 20_224, 20_224, 1_024, 5_056, 5_056],
  );
  assert.equal(amountAt(0, MEATBALLCRAFT, NEUTRONIUM), 100);
  assert.equal(amountAt(18, MADNESS_2), 10_000);
  assert.equal(amountAt(251), 1, 'there is no such recipe');
  assert.equal(amountAt(0, {publicationId: 'an export of today'}), 1, 'an export of today has it');
  assert.equal(amountAt(0, MEATBALLCRAFT, {id: 'minecraft.crafting'}), 1);
});

test('a recipe keeps the name that the game and shared trees know it by', async () => {
  for (const [recipe, category, index] of [[copper, NEUTRONIUM, 3], [coal, QUANTUM, 0]]) {
    assert.equal(
      await portableRecipeKey(category.id, applyCompressorAmounts(recipe, category, index, MEATBALLCRAFT)),
      await portableRecipeKey(category.id, recipe),
    );
  }
});
