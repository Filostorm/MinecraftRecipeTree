import assert from 'node:assert/strict';
import test from 'node:test';
import {UnknownRecipeError} from '../data/recipeLoader.ts';
import {findSharedTreeRecipes} from './sharedTreeRecipes.ts';

const recipe = (id, out) => ({id, in: [], out: [[[out, 1]]]});
const pack = {
  crafting: [recipe('a:gear', 'gear'), recipe('a:plate', 'plate'), recipe('b:plate', 'plate')],
  smelting: [recipe('a:plate', 'plate')],
};
const step = (itemKey, recipeKey, ref) => ({
  path: [],
  itemKey,
  source: {kind: 'recipe', recipeKey, ...(ref ? {ref} : {})},
});

/** Searches the pack above, and records which recipes had to be fetched for it. */
async function find(steps, {offline = []} = {}) {
  const categories = Object.keys(pack).map(id => ({id}));
  const requested = [];
  const progress = [];
  const result = await findSharedTreeRecipes(
    steps,
    {
      categories,
      async loadRecipe([categoryIndex, recipeIndex]) {
        const place = `${categoryIndex}:${recipeIndex}`;
        requested.push(place);
        if (offline.includes(place)) throw new Error('offline');
        const found = pack[categories[categoryIndex].id][recipeIndex];
        if (!found) throw new UnknownRecipeError('No such recipe.');
        return found;
      },
      choicesFor: itemKey =>
        categories.flatMap(({id}, categoryIndex) =>
          pack[id].flatMap(({out}, recipeIndex) =>
            out[0][0][0] === itemKey ? [{t: 'recipe', ref: [categoryIndex, recipeIndex]}] : [],
          ),
        ),
    },
    ({loaded, total}) => progress.push(`${loaded}/${total}`),
  );
  return {
    places: steps.map(wanted => result.refs.get(wanted)?.join(':') ?? null),
    loaded: [...result.recipes.keys()].sort(),
    unreachable: result.unreachableCount,
    requested,
    progress,
  };
}

test('fetches only the recipe a step points at when its name is right', async () => {
  const found = await find([
    step('plate', 'crafting|b:plate', [0, 2]),
    step('gear', 'crafting|a:gear', [0, 0]),
    step('plate', 'crafting|b:plate', [0, 2]),
  ]);
  assert.deepEqual(found.places, ['0:2', '0:0', '0:2']);
  assert.deepEqual(found.requested, ['0:2', '0:0']);
  assert.deepEqual(found.loaded, ['0:0', '0:2']);
  assert.equal(found.progress.at(-1), '2/2');
});

test('looks among the recipes of the item when a step points elsewhere or nowhere', async () => {
  const found = await find([
    // Another export moved this one; the place now holds a different recipe for the same item.
    step('plate', 'crafting|a:plate', [0, 2]),
    // This place belongs to another item, so it is not even looked at.
    step('gear', 'crafting|a:gear', [0, 1]),
    // The game never says where a recipe is.
    step('plate', 'smelting|a:plate'),
  ]);
  assert.deepEqual(found.places, ['0:1', '0:0', '1:0']);
  assert.deepEqual(found.requested, ['0:2', '0:1', '0:2', '0:0', '1:0']);
  assert.deepEqual(found.progress.at(-1), '5/5');
});

test('tells a recipe the pack does not have from one that did not arrive', async t => {
  t.mock.method(console, 'error', () => {});
  const missing = step('plate', 'crafting|c:plate');
  assert.deepEqual(
    (({places, unreachable}) => ({places, unreachable}))(await find([missing])),
    {places: [null], unreachable: 0},
  );
  const found = await find([missing, step('gear', 'crafting|a:gear', [0, 0])], {
    offline: ['0:0', '0:1'],
  });
  assert.deepEqual(found.places, [null, null]);
  assert.equal(found.unreachable, 2);
  // Searching on for a step whose own place could not be read would only fetch the same again.
  assert.deepEqual(found.requested, ['0:0', '0:1', '0:2']);
});
