import assert from 'node:assert/strict';
import test from 'node:test';
import {createLimiter} from './requestLimiter.ts';

test('runs a few tasks at once and starts the others in order', async () => {
  const limited = createLimiter(2);
  const started = [];
  const finish = new Map();
  const task = name => limited(() => {
    started.push(name);
    return new Promise(resolve => finish.set(name, () => resolve(name)));
  });
  const settle = () => new Promise(resolve => setImmediate(resolve));

  const all = Promise.all(['a', 'b', 'c', 'd'].map(task));
  await settle();
  assert.deepEqual(started, ['a', 'b']);
  finish.get('b')();
  await settle();
  assert.deepEqual(started, ['a', 'b', 'c']);
  finish.get('a')();
  finish.get('c')();
  await settle();
  finish.get('d')();
  assert.deepEqual(await all, ['a', 'b', 'c', 'd']);
});

test('a failed task gives its place to the next one', async () => {
  const limited = createLimiter(1);
  const failed = limited(async () => {
    throw new Error('offline');
  });
  const next = limited(async () => 'next');
  await assert.rejects(failed, /offline/u);
  assert.equal(await next, 'next');
  assert.equal(await limited(async () => 'later'), 'later');
});

test('refuses a limit that would never run anything', () => {
  assert.throws(() => createLimiter(0), /positive limit/u);
});
