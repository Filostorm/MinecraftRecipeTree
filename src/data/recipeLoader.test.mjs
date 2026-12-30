import assert from 'node:assert/strict';
import test from 'node:test';
import {PREVIEW_CATEGORY_FORMAT} from './previewAssets.ts';
import {MAX_PARALLEL_RECIPE_DOCUMENTS, createRecipeLoader} from './recipeLoader.ts';

const DESCRIPTOR = {
  publicationId: 'a'.repeat(64),
  displayName: 'Test pack',
  packVersion: '1',
  minecraftVersion: '1.20.1',
  slug: 'test-pack',
};
const PREVIEW_PACKS = [{
  path: 'assets/pack-000.bin',
  bytes: 1000,
  sha256: 'c'.repeat(64),
  index: {path: 'indexes/pack-000.bin', bytes: 28, sha256: 'd'.repeat(64), entries: 1},
}];

function recipe(id, extra = {}) {
  return {id, in: [], out: [[[`item|test:${id}`, 1]]], ...extra};
}

const category = (id, count) => ({id, title: id, dir: `recipes/${id.replace(':', '_')}`, count, catalysts: []});

function shardedList(dir, sizes) {
  const parts = [];
  let start = 0;
  sizes.forEach((count, index) => {
    parts.push({path: `${dir}/parts/part-${String(index).padStart(3, '0')}.json`, start, count, bytes: 1000 + index});
    start += count;
  });
  return {format: 'mrt-sharded-json-v1', kind: 'array', count: start, parts};
}

/** A pack held in memory that records what is downloaded, and how much of it at once. */
function pack({categories, files, descriptor = DESCRIPTOR, previews = null, structuredDataOnly = false}) {
  const downloads = [];
  let running = 0;
  let mostAtOnce = 0;
  const failures = new Set();
  const loader = createRecipeLoader({
    descriptor,
    categories,
    itemsByKey: new Map(),
    structuredDataOnly,
    exportUrl: path => `export/${path}`,
    previews: previews && {manifest: {packs: PREVIEW_PACKS}, url: path => `previews/${path}`},
    fetchDocument: async (url, expectedBytes) => {
      downloads.push(url);
      running += 1;
      mostAtOnce = Math.max(mostAtOnce, running);
      await new Promise(resolve => setImmediate(resolve));
      running -= 1;
      if (failures.has(url)) throw new Error(`offline: ${url}`);
      const value = url.startsWith('previews/') ? previews[url.slice(9)] : files[url.slice(7)];
      assert.ok(value !== undefined, `unexpected download ${url}`);
      // Every download parses new objects, exactly like the real one.
      return {value: structuredClone(value), bytes: expectedBytes ?? 1000};
    },
  });
  return {loader, downloads, failures, mostAtOnce: () => mostAtOnce};
}

test('recipes asked for one by one share the files they are in', async () => {
  const large = category('large', 6);
  const small = category('small', 2);
  const parts = shardedList(large.dir, [3, 3]);
  const recipes = Array.from({length: 6}, (_, index) => recipe(`large-${index}`));
  const {loader, downloads} = pack({
    categories: [large, small],
    files: {
      [`${large.dir}/recipes.json`]: parts,
      [parts.parts[0].path]: recipes.slice(0, 3),
      [parts.parts[1].path]: recipes.slice(3),
      [`${small.dir}/recipes.json`]: [recipe('small-0'), recipe('small-1')],
    },
  });
  const refs = [[0, 5], [1, 1], [0, 0], [0, 4], [1, 0], [0, 5]];
  const loaded = await Promise.all(refs.map(loader.getRecipe));
  assert.deepEqual(loaded.map(entry => entry.id), ['large-5', 'small-1', 'large-0', 'large-4', 'small-0', 'large-5']);
  assert.equal(new Set(downloads).size, downloads.length, 'no file is downloaded twice');
  assert.equal(downloads.length, 4);

  assert.equal(loader.peek([0, 5]), loaded[0]);
  assert.equal(loader.peek([0, 1]), undefined, 'peeking never loads');
  assert.deepEqual((await loader.getRecipes([[1, 1], [0, 1]])).map(entry => entry.id), ['small-1', 'large-1']);
  assert.equal(downloads.length, 4, 'files that are still in memory are used again');
});

test('a tree spread over many files downloads each of them once, a few at a time', async () => {
  const many = category('many', 200);
  const parts = shardedList(many.dir, Array(40).fill(5));
  // Together far more than the loader keeps, so finished files are dropped along the way.
  parts.parts.forEach(part => {
    part.bytes = 8 * 1024 * 1024;
  });
  const files = {[`${many.dir}/recipes.json`]: parts};
  for (const part of parts.parts) {
    files[part.path] = Array.from({length: part.count}, (_, index) => recipe(`many-${part.start + index}`));
  }
  const {loader, downloads, mostAtOnce} = pack({categories: [many], files});
  const refs = Array.from({length: 200}, (_, index) => [0, (index * 37) % 200]);
  const loaded = await loader.getRecipes(refs);
  assert.deepEqual(loaded.map(entry => entry.id), refs.map(([, index]) => `many-${index}`));
  assert.equal(downloads.length, 41);
  assert.equal(new Set(downloads).size, 41);
  assert.equal(mostAtOnce(), MAX_PARALLEL_RECIPE_DOCUMENTS);
});

test('one unavailable file fails its own recipes, and asking again retries it', async () => {
  const large = category('large', 4);
  const parts = shardedList(large.dir, [2, 2]);
  const {loader, failures} = pack({
    categories: [large],
    files: {
      [`${large.dir}/recipes.json`]: parts,
      [parts.parts[0].path]: [recipe('a'), recipe('b')],
      [parts.parts[1].path]: [recipe('c'), recipe('d')],
    },
  });
  failures.add(`export/${parts.parts[1].path}`);
  const results = await Promise.allSettled([[0, 0], [0, 2], [0, 3]].map(loader.getRecipe));
  assert.deepEqual(results.map(result => result.status), ['fulfilled', 'rejected', 'rejected']);
  await assert.rejects(loader.getRecipes([[0, 0], [0, 2]]), /offline/u);
  failures.clear();
  assert.equal((await loader.getRecipe([0, 2])).id, 'c');
});

test('adds the separate pictures, and explains a missing one only once', async context => {
  const reported = context.mock.method(console, 'error', () => {});
  const crafting = category('crafting', 3);
  const previewPath = 'categories/000/part-000.json';
  const {loader, downloads} = pack({
    categories: [crafting],
    files: {[`${crafting.dir}/recipes.json`]: [recipe('a'), recipe('b'), recipe('c')]},
    previews: {
      'categories/000.json': {
        format: PREVIEW_CATEGORY_FORMAT,
        categoryIndex: 0,
        categoryId: 'crafting',
        count: 3,
        parts: [{path: previewPath, start: 0, count: 3, bytes: 40}],
      },
      [previewPath]: [[0, 12, 34, 124, 62], null, [0, 60, 20, 100, 50]],
    },
  });
  const [first, second, third] = await loader.getRecipes([[0, 0], [0, 1], [0, 2]]);
  assert.deepEqual([first.img, first.w, first.h], ['recipe-assets/s/000-12-34.webp', 124, 62]);
  assert.equal(second.img, undefined);
  assert.equal(third.w, 100);
  assert.equal(downloads.filter(url => url.startsWith('previews/')).length, 2);
  assert.equal(reported.mock.callCount(), 1);
  assert.match(reported.mock.calls[0].arguments[0], /preview is unavailable/u);
});

test('refuses references and files that do not match the pack', async context => {
  context.mock.method(console, 'error', () => {});
  const small = category('small', 2);
  const wrongCount = category('wrong', 5);
  const {loader} = pack({
    categories: [small, wrongCount],
    files: {
      [`${small.dir}/recipes.json`]: [recipe('a')],
      [`${wrongCount.dir}/recipes.json`]: shardedList(wrongCount.dir, [2]),
    },
  });
  await assert.rejects(loader.getRecipe([0, 2]), /out-of-range/u);
  await assert.rejects(loader.getRecipe([9, 0]), /out-of-range/u);
  await assert.rejects(loader.getRecipe('0:1'), /malformed/u);
  await assert.rejects(loader.getRecipe([0, 0]), /expected 2 recipe objects/u);
  await assert.rejects(loader.getRecipe([1, 0]), /declares 5/u);

  const pictured = pack({
    categories: [small],
    files: {[`${small.dir}/recipes.json`]: [recipe('a', {img: 'a.png'}), recipe('b')]},
    structuredDataOnly: true,
  });
  await assert.rejects(pictured.loader.getRecipe([0, 1]), /contain exported preview references/u);
});

test('machine layouts added to older packs survive their file being dropped from memory', async () => {
  // The first published Multiblock Madness 2 has no layouts of its own. The app adds them, for
  // example to its fifth and sixth machine.
  const machines = category('multiblocked:multiblock_info', 6);
  const large = category('large', 8);
  const parts = shardedList(large.dir, Array(8).fill(1));
  parts.parts.forEach(part => {
    part.bytes = 8 * 1024 * 1024;
  });
  const {loader, downloads} = pack({
    descriptor: {
      ...DESCRIPTOR,
      publicationId: '2bd0bebe754d3889d401083517249b722869b802b31adc208598fe3bb41e1109',
    },
    categories: [machines, large],
    files: {
      [`${machines.dir}/recipes.json`]: Array.from({length: 6}, (_, index) => recipe(`machine-${index}`)),
      [`${large.dir}/recipes.json`]: parts,
      ...Object.fromEntries(parts.parts.map((part, index) => [part.path, [recipe(`large-${index}`)]])),
    },
  });
  assert.ok((await loader.getRecipe([0, 4])).structure);
  await loader.getRecipes(Array.from({length: 8}, (_, index) => [1, index]));
  assert.ok((await loader.getRecipe([0, 5])).structure);
  assert.equal(
    downloads.filter(url => url.endsWith('multiblock_info/recipes.json')).length,
    2,
    'the large files pushed the small one out of memory',
  );
});
