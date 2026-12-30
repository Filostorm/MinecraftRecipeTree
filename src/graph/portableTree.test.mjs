import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assertPortableTreePackMatches,
  buildPortableTree,
  parsePortableTree,
  portableRecipeKey,
  portableRecipeNameFitsCategory,
  portableRecipeNames,
} from './portableTree.ts';

test('reconstructs the exact 1.12 semantic identity for legacy hosted recipes', async () => {
  const recipe = {
    in: [
      [['item|thermalfoundation:material:295', 1]],
      [['item|minecraft:redstone_block', 2]],
    ],
    out: [[['item|deepmoblearning:simulation_chamber', 1]]],
  };
  assert.equal(
    await portableRecipeKey('extendedcrafting:table_crafting_5x5', recipe),
    'extendedcrafting:table_crafting_5x5|semantic-v1:' +
      '7d9a8c480fa71830f088747e569b15784dcacbaf37a4b063bcef56b379a72c9e',
  );
  assert.equal(
    await portableRecipeKey('minecraft.crafting', {...recipe, id: 'example:registered'}),
    'minecraft.crafting|example:registered',
  );
});

test('recognizes legacy ProjectE recipe names and rules out other categories by name', async () => {
  const recipe = {
    id: 'projecte:emc/24f65000',
    in: [[['item|minecraft:iron_ingot', 1]]],
    out: [[['item|minecraft:gold_ingot', 1]]],
  };
  assert.deepEqual(await portableRecipeNames('projecte:emc_transmutation', recipe), [
    'projecte:emc_transmutation|projecte:emc/24f65000',
    'projecte:emc/24f65000',
  ]);
  assert.deepEqual(await portableRecipeNames('minecraft.crafting', recipe), [
    'minecraft.crafting|projecte:emc/24f65000',
  ]);
  assert.deepEqual(await portableRecipeNames('minecraft.crafting', {in: [], out: []}), []);

  assert.ok(portableRecipeNameFitsCategory('minecraft.crafting|a:b', 'minecraft.crafting'));
  assert.ok(!portableRecipeNameFitsCategory('minecraft.crafting|a:b', 'minecraft.smelting'));
  assert.ok(!portableRecipeNameFitsCategory('minecraft.crafting_large|a:b', 'minecraft.crafting'));
  assert.ok(portableRecipeNameFitsCategory('projecte:emc/24f65000', 'projecte:emc_transmutation'));
  assert.ok(!portableRecipeNameFitsCategory('projecte:emc/24f65000', 'minecraft.crafting'));
});

const descriptor = {
  slug: 'test-pack',
  displayName: 'Test Pack',
  minecraftVersion: '1.20.1',
  packVersion: '1.0.0',
  publicationId: 'sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  previewAssetSetId: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  isDefault: false,
};

test('round-trips a portable recipe tree with stable JEI recipe identities', () => {
  const session = {
    version: 2,
    rootKey: 'item|minecraft:stone',
    direction: 'inputs',
    productionPlan: {amount: 64, windowSeconds: 1},
    selections: [
      {
        path: [],
        itemKey: 'item|minecraft:stone',
        source: {kind: 'recipe', ref: [3, 7]},
      },
    ],
  };
  const share = buildPortableTree(
    session,
    descriptor,
    new Map([[session.selections[0].source, {recipeKey: 'minecraft:crafting|minecraft:stone'}]]),
    '2026-08-01T00:00:00.000Z',
  );
  const parsed = parsePortableTree(JSON.stringify(share));
  assert.deepEqual(parsed.selections, [
    {
      ...session.selections[0],
      source: {...session.selections[0].source, recipeKey: 'minecraft:crafting|minecraft:stone'},
    },
  ]);
  assert.deepEqual(parsed.productionPlan, session.productionPlan);
});

test('rejects oversized and unsupported payloads', () => {
  assert.throws(() => parsePortableTree('{}'), /not a supported/);
  assert.throws(() => parsePortableTree('x'.repeat(1_048_577)), /1 MiB/);
});

test('accepts the ref-free payload emitted by the in-game JEI viewer', () => {
  const parsed = parsePortableTree(JSON.stringify({
    format: 'minecraft-recipe-tree',
    version: 1,
    createdAt: '2026-08-01T00:00:00Z',
    pack: {minecraftVersion: '1.20.1', name: 'In-game JEI'},
    rootKey: 'item|minecraft:stone',
    direction: 'inputs',
    productionPlan: {amount: 64, windowSeconds: 1},
    selections: [{
      path: [],
      itemKey: 'item|minecraft:stone',
      source: {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:stone'},
    }],
  }));
  assert.deepEqual(parsed.selections[0].source, {
    kind: 'recipe',
    recipeKey: 'minecraft:crafting|minecraft:stone',
  });
});

test('requires a shared history to match the selected pack publication and version', () => {
  const history = parsePortableTree(JSON.stringify({
    format: 'minecraft-recipe-tree',
    version: 1,
    createdAt: '2026-08-20T00:00:00Z',
    pack: {
      minecraftVersion: '1.20.1',
      name: 'Test Pack',
      version: '1.0.0',
      slug: 'test-pack',
      publicationId: descriptor.publicationId,
    },
    rootKey: 'item|minecraft:stone',
    direction: 'inputs',
    selections: [],
  }));
  assert.doesNotThrow(() => assertPortableTreePackMatches(history, descriptor));
  assert.throws(
    () => assertPortableTreePackMatches(history, {...descriptor, packVersion: '2.0.0'}),
    /pack version 1\.0\.0/,
  );
  assert.throws(
    () => assertPortableTreePackMatches(history, {...descriptor, displayName: 'A Different Pack'}),
    /selected pack is A Different Pack/,
  );
  assert.throws(
    () => assertPortableTreePackMatches(history, {
      ...descriptor,
      publicationId: 'sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
    }),
    /different publication/,
  );
});
