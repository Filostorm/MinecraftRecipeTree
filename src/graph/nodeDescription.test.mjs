import assert from 'node:assert/strict';
import test from 'node:test';
import {describeItemNode, itemTapAction, shortChance} from './nodeDescription.ts';

const node = {id: 'root.s.0', key: 'item|minecraft:stick'};
const plain = {name: 'Stick', requiredAmount: 4, terminalLabel: null, deferredDuplicate: false};

test('an item says its name, its amount and what can be done with it', () => {
  assert.equal(describeItemNode(node, plain, ['choose source']), 'Stick, quantity ×4, choose source');
});

test('an item says what is special about it', () => {
  assert.equal(
    describeItemNode(
      {...node, nonConsumed: true, consumptionProbability: 0.125, productionProbability: null},
      {
        ...plain,
        terminalLabel: 'no recipe',
        byproductCoverage: {creditedAmount: 1, remainingAmount: 3},
      },
      [null, false],
    ),
    'Stick, quantity ×4, no recipe, ×1 supplied by byproduct, ×3 still needed, ' +
      'tool or catalyst, 12.5 percent consume chance, unknown produce chance',
  );
});

test('a tap goes to the recipe that already supplies the item', () => {
  const byproductCoverage = {creditedAmount: 4, remainingAmount: 0};
  assert.equal(
    itemTapAction({isRoot: false, canChoose: true, byproductCoverage}),
    'navigate to producing recipe',
  );
  assert.equal(itemTapAction({isRoot: true, canChoose: true}), 'open amount and recipe controls');
  assert.equal(itemTapAction({isRoot: false, canChoose: false}), null);
});

test('a chance is short on the node', () => {
  assert.equal(shortChance(0.3333), '33.33%');
  assert.equal(shortChance(null), '?');
});
