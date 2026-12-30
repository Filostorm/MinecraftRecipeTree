import assert from 'node:assert/strict';
import test from 'node:test';
import {bubbleMapOf} from './bubbleMap.ts';
import {indexTree} from './treeMapIndex.ts';

let ids = 0;
const item = (key, amount, inputs, ancestors = []) => {
  const node = {id: `${key}#${(ids += 1)}`, key, amount, ancestors};
  if (inputs) {
    const above = [...ancestors, key];
    node.source = {kind: 'recipe', ref: [0, ids], inputs: inputs.map(input => input(above))};
  }
  return node;
};
const of = (key, amount, ...inputs) => ancestors =>
  item(key, amount, inputs.length > 0 ? inputs : undefined, ancestors);
const mapOf = root => bubbleMapOf(indexTree(root, node => node.amount), root);
const find = (map, id) => map.bubbles.find(bubble => bubble.id === id);

test('an item is one bubble, as large as all of the tree together takes', () => {
  const map = mapOf(
    item('machine', 1, [of('plate', 4, of('ingot', 4)), of('gear', 2, of('ingot', 8)), of('ingot', 5)]),
  );
  assert.deepEqual(
    map.bubbles.map(({id}) => id),
    ['machine', 'plate', 'ingot', 'gear'],
  );
  assert.equal(find(map, 'ingot').size, 17);
  assert.equal(find(map, 'plate').size, 4);
  assert.equal(find(map, 'gear').size, 2);
});

test('two of one thing and one of another look two to one', () => {
  const map = mapOf(item('stick', 1, [of('plank', 2), of('glue', 1)]));
  assert.equal(find(map, 'plank').size / find(map, 'glue').size, 2);
});

test('what the tree is for stays easy to find among large amounts', () => {
  const map = mapOf(item('machine', 1, [of('ingot', 80), of('bolt', 1)]));
  assert.equal(find(map, 'machine').size, 16);
  assert.equal(find(map, 'bolt').size, 1);
});

test('a bubble belongs beside the item closest to the goal that asks for it', () => {
  const map = mapOf(
    item('machine', 1, [of('gear', 1, of('rod', 1, of('ingot', 1))), of('plate', 1, of('ingot', 1))]),
  );
  assert.equal(find(map, 'machine').from, undefined);
  assert.equal(find(map, 'gear').from, 'machine');
  assert.equal(find(map, 'rod').from, 'gear');
  assert.equal(find(map, 'ingot').from, 'plate');
  assert.deepEqual(
    map.bubbles.map(({id}) => id),
    ['machine', 'gear', 'plate', 'rod', 'ingot'],
  );
});

test('two items are linked once, however often one goes into the other', () => {
  const plate = of('plate', 1, of('ingot', 1));
  const map = mapOf(item('machine', 1, [plate, plate, of('ingot', 3, of('ingot', 1))]));
  assert.deepEqual(
    map.links.map(({into, from}) => `${into}<${from}`).sort(),
    ['machine<ingot', 'machine<plate', 'plate<ingot'],
  );
});

test('a tree nothing has been chosen for yet is a single bubble', () => {
  const map = mapOf(item('machine', 1));
  assert.deepEqual(
    map.bubbles.map(({id, size}) => [id, size]),
    [['machine', 1]],
  );
  assert.deepEqual(map.links, []);
});

test('an item without a known amount still has a bubble', () => {
  const map = mapOf(item('machine', 1, [of('essence', null), of('ingot', 3)]));
  assert.equal(find(map, 'essence').size, 1);
});
