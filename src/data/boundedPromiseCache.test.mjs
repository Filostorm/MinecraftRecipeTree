import assert from 'node:assert/strict';
import test from 'node:test';
import {BoundedPromiseCache} from './boundedPromiseCache.ts';

const sized = (value, bytes = 1) => async () => ({value, bytes});
const loadNothing = async () => {
  throw new Error('a kept value must not be loaded again');
};

/** A load that finishes when told to. */
function pendingLoad() {
  let finish;
  let fail;
  const promise = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return {load: () => promise, finish, fail};
}

test('keeps the most recently used values up to its number of entries', async () => {
  const cache = new BoundedPromiseCache(2, 100);
  await cache.getOrLoad('a', sized('A'));
  await cache.getOrLoad('b', sized('B'));
  assert.equal(await cache.getOrLoad('a', loadNothing), 'A');
  await cache.getOrLoad('c', sized('C'));

  assert.equal(await cache.getOrLoad('a', loadNothing), 'A');
  assert.equal(await cache.getOrLoad('b', sized('B again')), 'B again');
});

test('keeps values up to its number of bytes, and still returns one that is larger', async () => {
  const cache = new BoundedPromiseCache(10, 10);
  await cache.getOrLoad('a', sized('A', 6));
  await cache.getOrLoad('b', sized('B', 6));
  assert.equal(await cache.getOrLoad('b', loadNothing), 'B');
  assert.equal(await cache.getOrLoad('a', sized('A again', 1)), 'A again');

  assert.equal(await cache.getOrLoad('large', sized('Large', 50)), 'Large');
  assert.equal(await cache.getOrLoad('large', sized('Large again', 50)), 'Large again');
});

test('a load in progress is shared and never dropped, however many others finish', async () => {
  const cache = new BoundedPromiseCache(1, 10);
  const slow = pendingLoad();
  const first = cache.getOrLoad('slow', slow.load);
  for (const key of ['a', 'b', 'c']) await cache.getOrLoad(key, sized(key));
  const second = cache.getOrLoad('slow', loadNothing);
  slow.finish({value: 'Slow', bytes: 1});
  assert.deepEqual(await Promise.all([first, second]), ['Slow', 'Slow']);
});

test('a failure reaches everyone who asked and is then forgotten', async () => {
  const cache = new BoundedPromiseCache(2, 10);
  const failing = pendingLoad();
  const both = Promise.allSettled([
    cache.getOrLoad('a', failing.load),
    cache.getOrLoad('a', loadNothing),
  ]);
  failing.fail(new Error('offline'));
  assert.deepEqual((await both).map(result => result.reason.message), ['offline', 'offline']);
  assert.equal(await cache.getOrLoad('a', sized('A')), 'A');
});

test('refuses limits that could never hold anything', () => {
  assert.throws(() => new BoundedPromiseCache(0, 1), /entry limit/u);
  assert.throws(() => new BoundedPromiseCache(1, 0), /byte limit/u);
});
