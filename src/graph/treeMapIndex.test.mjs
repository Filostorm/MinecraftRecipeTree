import assert from 'node:assert/strict';
import test from 'node:test';
import {
  goesInto,
  indexTree,
  madeFrom,
  pathToNode,
  placeWithoutSource,
  shareToGet,
  sourcesOf,
} from './treeMapIndex.ts';

let ids = 0;
/** An item needed so many times, and what it is made from. */
const item = (key, amount, inputs, more = {}) => ({
  id: `${key}#${(ids += 1)}`,
  key,
  amount,
  ancestors: [],
  ...(inputs ? {source: {kind: 'recipe', ref: [0, ids], inputs}} : {}),
  ...more,
});
const amountFor = node => node.amount;

test('an item is listed once, with everything the tree wants of it', () => {
  const root = item('machine', 1, [
    item('plate', 4, [item('ingot', 4)]),
    item('gear', 2, [item('ingot', 8), item('rod', 3, [item('ingot', 1)])]),
    item('ingot', 5),
  ]);
  const index = indexTree(root, amountFor);
  assert.deepEqual(
    index.items.map(({key, amount, places, crafted}) => [key, amount, places.length, crafted]),
    [
      ['plate', 4, 1, 1],
      ['ingot', 18, 4, 0],
      ['gear', 2, 1, 1],
      ['rod', 3, 1, 1],
    ],
  );
  assert.equal(index.recipes, 4);
  assert.equal(index.nodes.size, 8);
});

test('a tool is needed as often as the place that wants the most of them', () => {
  const tool = amount => item('hammer', amount, undefined, {nonConsumed: true});
  const index = indexTree(item('root', 1, [tool(1), tool(3), tool(2)]), amountFor);
  assert.equal(index.items[0].amount, 3);
  assert.equal(index.items[0].places.length, 3);
});

test('one place without an amount leaves the whole item without one', () => {
  const index = indexTree(
    item('root', 1, [item('essence', 4), item('essence', null), item('essence', 2)]),
    amountFor,
  );
  assert.equal(index.items[0].amount, null);
});

test('places that take anything of the same tag count as one item', () => {
  const planks = key => item(key, 2, undefined, {tag: 'planks', variantCount: 6});
  const index = indexTree(item('root', 1, [planks('oak'), planks('birch'), item('oak', 1)]), amountFor);
  assert.deepEqual(
    index.items.map(({id, amount}) => [id, amount]),
    [
      ['#planks', 4],
      ['oak', 1],
    ],
  );
});

test('the root is only listed when the tree needs it again', () => {
  assert.deepEqual(
    indexTree(item('seed', 1, [item('water', 1)]), amountFor).items.map(({key}) => key),
    ['water'],
  );
  assert.deepEqual(
    indexTree(item('seed', 1, [item('water', 1), item('seed', 1)]), amountFor)
      .items.map(({key, places}) => [key, places.length])
      .sort(),
    [
      ['seed', 2],
      ['water', 1],
    ],
  );
});

test('it knows what an item is made from and what it goes into, most often first', () => {
  const plate = () => item('plate', 1, [item('ingot', 1), item('hammer', 1)]);
  const root = item('machine', 1, [plate(), plate(), item('gear', 1, [plate(), item('ingot', 4)])]);
  const index = indexTree(root, amountFor);
  const find = key => index.items.find(candidate => candidate.key === key);
  const list = relations => relations.map(({item: related, places}) => [related.key, places]);
  assert.deepEqual(list(madeFrom(index, find('plate'))), [
    ['ingot', 3],
    ['hammer', 3],
  ]);
  assert.deepEqual(list(goesInto(index, find('plate'))), [
    ['machine', 2],
    ['gear', 1],
  ]);
  assert.deepEqual(list(goesInto(index, find('ingot'))), [
    ['plate', 3],
    ['gear', 1],
  ]);
  assert.deepEqual(list(madeFrom(index, find('ingot'))), []);
});

test('each recipe of an item is shown once, that of the place looked at first', () => {
  const by = (ref, more) => item('plate', 1, null, {source: {kind: 'recipe', ref, inputs: []}, ...more});
  const pressed = by([3, 1]);
  const again = by([3, 1]);
  const folded = item('plate', 1, null, {collapsedSource: {kind: 'recipe', ref: [4, 0], inputs: []}});
  const root = item('machine', 1, [pressed, again, folded, item('plate', 1)]);
  const index = indexTree(root, amountFor);
  const plate = index.items.find(({key}) => key === 'plate');
  const refs = sources => sources.map(({ref}) => ref);
  assert.deepEqual(refs(sourcesOf(plate)), [[3, 1], [4, 0]]);
  assert.deepEqual(refs(sourcesOf(plate, folded)), [[4, 0], [3, 1]]);
  assert.deepEqual(sourcesOf({...plate, places: [root.source.inputs[3]]}), []);
});

test('the way down to a place starts at the root', () => {
  const ingot = item('ingot', 1);
  const root = item('machine', 1, [item('gear', 1, [item('rod', 1, [ingot])])]);
  const index = indexTree(root, amountFor);
  assert.deepEqual(
    pathToNode(index, ingot).map(({key}) => key),
    ['machine', 'gear', 'rod', 'ingot'],
  );
  assert.deepEqual(pathToNode(index, root), [root]);
});

test('an item counts as crafted where its recipe is open elsewhere, but not once that is gone', () => {
  const plate = item('plate', 1, [item('ingot', 1)]);
  const deferred = ref => item('plate', 1, undefined, {deferredRecipeExpansion: {ref}});
  const elsewhere = deferred(plate.source.ref);
  const orphan = deferred([7, 7]);
  const index = indexTree(item('machine', 1, [plate, elsewhere, orphan]), amountFor);
  const [plates] = index.items;
  assert.equal(plates.places.length, 3);
  assert.equal(plates.crafted, 2);
  assert.equal(index.recipes, 2);
});

test('what is mined or dropped still has to be gathered, though its source is settled', () => {
  const ore = item('ore', 2, undefined, {source: {kind: 'block', blockKey: 'ore', inputs: []}});
  const index = indexTree(item('machine', 1, [ore]), amountFor);
  assert.equal(index.items[0].crafted, 0);
  assert.equal(index.recipes, 1);
  assert.equal(placeWithoutSource(index, index.items[0]), undefined);
});

test('a recipe goes to a place that has none, never inside the item itself', () => {
  const recursive = item('dust', 1, undefined, {cyclic: true});
  const below = item('dust', 1, undefined, {ancestors: ['machine', 'dust']});
  const loading = item('dust', 1, undefined, {loading: true});
  const free = item('dust', 1);
  const placeIn = (...places) => {
    const index = indexTree(item('machine', 1, places), amountFor);
    return placeWithoutSource(index, index.items[0]);
  };
  assert.equal(placeIn(recursive, below, loading), undefined);
  assert.equal(placeIn(recursive, item('dust', 1, [item('ore', 1)]), free), free);

  const made = item('dust', 1, [item('ore', 1)]);
  const waitingFor = ref => item('dust', 1, undefined, {deferredRecipeExpansion: {ref}});
  const orphan = waitingFor([7, 7]);
  assert.equal(placeIn(made, waitingFor(made.source.ref)), undefined);
  assert.equal(placeIn(made, orphan), orphan);
});

test('how much of an item there is still to get goes by the amounts, where they are known', () => {
  const made = amount => item('plate', amount, [item('ingot', amount)]);
  const shareOf = (places, toGet) =>
    shareToGet(indexTree(item('machine', 1, places), amountFor).items[0], toGet);
  assert.equal(shareOf([item('plate', 3), item('plate', 1)]), 1);
  assert.equal(shareOf([made(3), made(1)]), 0);
  assert.equal(shareOf([made(3), item('plate', 1)], new Map([['plate', 1]])), 0.25);
  assert.equal(shareOf([made(3), item('plate', 1)]), 0.5);
});
