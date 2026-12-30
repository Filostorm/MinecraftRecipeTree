import assert from 'node:assert/strict';
import test from 'node:test';
import {UnknownRecipeError} from '../data/recipeLoader.ts';
import {loadRecipesTogether, RECIPE_STALL_MS} from './treeRecipes.ts';

const silence = t => {
  t.mock.method(console, 'error', () => {});
};
/** Lets every promise that is ready to continue do so. */
const settle = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};
/** Lets time pass second by second. A single long tick would look like a sleeping device. */
const pass = async (t, milliseconds) => {
  await settle();
  for (let elapsed = 0; elapsed < milliseconds; elapsed += 1000) {
    t.mock.timers.tick(1000);
    await settle();
  }
};

test('asks for every distinct recipe at once and counts them as they arrive', async () => {
  const requests = [];
  const received = [];
  const progress = [];
  const loading = loadRecipesTogether(
    [[0, 1], [0, 2], [0, 1], [3, 0]],
    ref => {
      requests.push(ref.join(':'));
      return Promise.resolve({id: ref.join(':')});
    },
    (ref, recipe) => received.push([ref.join(':'), recipe.id]),
    ({loaded, total}) => progress.push(`${loaded}/${total}`),
  );
  assert.deepEqual(requests, ['0:1', '0:2', '3:0']);
  assert.deepEqual(await loading, []);
  assert.deepEqual(received, [['0:1', '0:1'], ['0:2', '0:2'], ['3:0', '3:0']]);
  assert.deepEqual(progress, ['1/3', '2/3', '3/3']);
  assert.deepEqual(await loadRecipesTogether([], () => assert.fail(), () => assert.fail()), []);
});

test('tells recipes that could not be fetched from ones the pack does not have', async t => {
  silence(t);
  const received = [];
  const unreachable = await loadRecipesTogether(
    [[0, 0], [0, 1], [0, 2]],
    async ref => {
      if (ref[1] === 1) throw new UnknownRecipeError('No such recipe.');
      if (ref[1] === 2) throw new Error('offline');
      return {id: 'here'};
    },
    ref => received.push(ref),
  );
  assert.deepEqual(received, [[0, 0]]);
  assert.deepEqual(unreachable, [[0, 2]]);
});

test('gives up only after nothing has arrived for a while', async t => {
  silence(t);
  t.mock.timers.enable({apis: ['setTimeout', 'Date']});
  const arrivals = new Map();
  const received = [];
  let unreachable;
  void loadRecipesTogether(
    [[0, 0], [0, 1], [0, 2]],
    ref => new Promise(resolve => arrivals.set(ref[1], () => resolve({id: `${ref[1]}`}))),
    ref => received.push(ref[1]),
  ).then(result => {
    unreachable = result;
  });

  await pass(t, RECIPE_STALL_MS - 1000);
  arrivals.get(0)();
  // Past the first deadline, but a recipe came just before it.
  await pass(t, RECIPE_STALL_MS - 1000);
  assert.equal(unreachable, undefined);
  await pass(t, 1000);
  assert.deepEqual(received, [0]);
  assert.deepEqual(unreachable, [[0, 1], [0, 2]]);
  // One that turns up after all is no longer wanted.
  arrivals.get(1)();
  await settle();
  assert.deepEqual(received, [0]);
});

test('does not mistake a sleeping device for recipes that never came', async t => {
  silence(t);
  t.mock.timers.enable({apis: ['setTimeout', 'Date']});
  let arrive;
  let unreachable;
  void loadRecipesTogether(
    [[0, 0]],
    () => new Promise(resolve => (arrive = () => resolve({id: 'late'}))),
    () => {},
  ).then(result => {
    unreachable = result;
  });
  // The app was in the background for an hour, and its timer runs when it returns.
  t.mock.timers.tick(3_600_000);
  await pass(t, RECIPE_STALL_MS - 1000);
  assert.equal(unreachable, undefined);
  arrive();
  await settle();
  assert.deepEqual(unreachable, []);
});
