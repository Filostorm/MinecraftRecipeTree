import assert from 'node:assert/strict';
import test from 'node:test';

import {RecipeSessionCache, recipeSessionCacheKey} from './recipeSessionCache.ts';

function recipe(id) {
  return {id, in: [], out: []};
}

const load = value => async () => value;
const loadNothing = async () => {
  throw new Error('a kept recipe must not be loaded again');
};

test('keeps recently resolved recipes available synchronously', async () => {
  const cache = new RecipeSessionCache(2);
  const first = recipe('first');
  assert.equal(cache.peek([3, 7]), undefined);
  assert.equal(await cache.getOrLoad([3, 7], load(first)), first);

  assert.equal(recipeSessionCacheKey([3, 7]), '3:7');
  assert.equal(cache.peek([3, 7]), first);
  assert.equal(await cache.getOrLoad([3, 7], loadNothing), first);
});

test('evicts the least recently used resolved recipe at its bound', async () => {
  const cache = new RecipeSessionCache(2);
  const first = recipe('first');
  const third = recipe('third');
  await cache.getOrLoad([0, 0], load(first));
  await cache.getOrLoad([0, 1], load(recipe('second')));

  assert.equal(await cache.getOrLoad([0, 0], loadNothing), first);
  await cache.getOrLoad([0, 2], load(third));

  assert.equal(cache.peek([0, 0]), first);
  assert.equal(cache.peek([0, 1]), undefined);
  assert.equal(cache.peek([0, 2]), third);
});

test('a recipe asked for twice at once is loaded a single time', async () => {
  const cache = new RecipeSessionCache();
  const wanted = recipe('wanted');
  let loads = 0;
  let finish;
  const slowLoad = () => {
    loads += 1;
    return new Promise(resolve => {
      finish = () => resolve(wanted);
    });
  };
  const both = Promise.all([cache.getOrLoad([1, 2], slowLoad), cache.getOrLoad([1, 2], slowLoad)]);
  finish();
  assert.deepEqual(await both, [wanted, wanted]);
  assert.equal(loads, 1);
});

test('a failed load is forgotten, so asking again tries again', async () => {
  const cache = new RecipeSessionCache();
  await assert.rejects(
    cache.getOrLoad([1, 2], async () => {
      throw new Error('offline');
    }),
    /offline/u,
  );
  const wanted = recipe('wanted');
  assert.equal(await cache.getOrLoad([1, 2], load(wanted)), wanted);
});
