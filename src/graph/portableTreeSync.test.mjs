import assert from 'node:assert/strict';
import test from 'node:test';

const {
  assertPortableTreePackMatches,
  parsePortableTree,
  portableTreeBelongsToPack,
  rebaseSyncedPortableTree,
} = await import('./portableTree.ts');

const descriptor = {
  minecraftVersion: '1.20.1',
  displayName: 'Example Pack',
  packVersion: '2.0.0',
  slug: 'example-pack',
  publicationId: 'b'.repeat(64),
};

function share(pack) {
  return parsePortableTree(JSON.stringify({
    format: 'minecraft-recipe-tree',
    version: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    pack,
    rootKey: 'item|minecraft:piston',
    direction: 'inputs',
    selections: [{
      path: [],
      itemKey: 'item|minecraft:piston',
      source: {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:piston', ref: [3, 41]},
    }],
  }));
}

test('a synced tree belongs to the pack it names, whatever publication it was built against', () => {
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.20.1', name: 'Example Pack'}, descriptor), true);
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.20.1', name: null}, descriptor), true);
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.20.1'}, descriptor), true);
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.21.1', name: 'Example Pack'}, descriptor), false);
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.20.1', name: 'Other Pack'}, descriptor), false);
  assert.equal(portableTreeBelongsToPack({minecraftVersion: '1.20.1', slug: 'other'}, descriptor), false);
});

test('a tree from an older publication of the same pack is re-targeted by stable recipe key', () => {
  const older = share({
    minecraftVersion: '1.20.1',
    name: 'Example Pack',
    version: '1.9.0',
    slug: 'example-pack',
    publicationId: 'a'.repeat(64),
  });
  assert.throws(() => assertPortableTreePackMatches(older, descriptor));
  const rebased = rebaseSyncedPortableTree(older, descriptor);
  assertPortableTreePackMatches(rebased, descriptor);
  assert.deepEqual(rebased.pack, {minecraftVersion: '1.20.1', name: 'Example Pack', slug: 'example-pack'});
  assert.equal(rebased.selections[0].source.recipeKey, 'minecraft:crafting|minecraft:piston');
  assert.equal('ref' in rebased.selections[0].source, false);
  // The original is left untouched for the caller.
  assert.deepEqual(older.selections[0].source.ref, [3, 41]);
});

test('a tree from the selected publication keeps its fast recipe references', () => {
  const current = share({
    minecraftVersion: '1.20.1',
    name: 'Example Pack',
    version: '2.0.0',
    slug: 'example-pack',
    publicationId: 'b'.repeat(64),
  });
  assert.equal(rebaseSyncedPortableTree(current, descriptor), current);
});

test('a tree built in game names no publication and opens against the selected one', () => {
  const inGame = share({minecraftVersion: '1.20.1', name: 'Example Pack', version: '1.9.0'});
  const rebased = rebaseSyncedPortableTree(inGame, descriptor);
  assertPortableTreePackMatches(rebased, descriptor);
  assert.equal('version' in rebased.pack, false);
});

test('a tree for another pack is passed through so the pack check reports it', () => {
  const other = share({minecraftVersion: '1.20.1', name: 'Other Pack'});
  assert.equal(rebaseSyncedPortableTree(other, descriptor), other);
  assert.throws(() => assertPortableTreePackMatches(other, descriptor), /Other Pack/);
});
