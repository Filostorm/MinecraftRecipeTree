import assert from 'node:assert/strict';
import test from 'node:test';
import {packNameKey, samePackName} from '../data/packName.ts';
import {NO_WORLD, groupTreesByPack, itemLabelFromKey, treesOfWorld, worldChoices} from './treePacks.ts';

const tree = (id, minecraftVersion, packName, revision) => ({
  id, minecraftVersion, packName, revision, rootKey: 'item|minecraft:piston', source: 'minecraft', updatedAt: 0,
});
const meatball = {slug: 'meatballcraft', displayName: 'MeatballCraft', minecraftVersion: '1.12.2'};
const madness = {slug: 'multiblock-madness', displayName: 'Multiblock Madness', minecraftVersion: '1.12.2'};
const madness2 = {slug: 'multiblock-madness-2', displayName: 'Multiblock Madness 2', minecraftVersion: '1.18.2'};

test('one pack written several ways is one pack, and different packs stay apart', () => {
  assert.ok(samePackName('MeatballCraft', 'Meatballcraft'));
  assert.ok(samePackName('Epoch: Genesis', 'EpochGenesis'));
  assert.ok(!samePackName('Multiblock Madness', 'Multiblock Madness 2'));
  assert.ok(!samePackName('All the Mods 10', 'All the Mods 10 - To the Sky'));
  assert.equal(packNameKey(' ★ '), '★');
});

test('trees of every pack are listed, with the pack that can open them', () => {
  const trees = [
    tree('a', '1.12.2', 'Meatballcraft', 9),
    tree('b', '1.18.2', 'Multiblock Madness 2', 8),
    tree('c', '1.12.2', 'MeatballCraft', 7),
    tree('d', '1.20.1', 'My Own Pack', 6),
    tree('e', '1.18.2', 'multiblock madness 2', 5),
    tree('f', '1.18.2', null, 4),
  ];
  const {packTrees, otherPacks} = groupTreesByPack(trees, meatball, [meatball, madness, madness2]);
  assert.deepEqual(packTrees.map(entry => entry.id), ['a', 'c']);
  assert.deepEqual(
    otherPacks.map(pack => [pack.name, pack.dataset?.slug ?? null, pack.trees.map(entry => entry.id)]),
    [
      ['Multiblock Madness 2', 'multiblock-madness-2', ['b', 'e']],
      ['My Own Pack', null, ['d']],
      ['Minecraft', null, ['f']],
    ],
  );
});

test('an item of a pack that is not loaded still has a readable name', () => {
  assert.equal(itemLabelFromKey('item|minecraft:sticky_piston'), 'Sticky Piston');
  assert.equal(itemLabelFromKey('fluid|gregtech:sulfuric_acid'), 'Sulfuric Acid');
  assert.equal(itemLabelFromKey('item|minecraft:planks@2'), 'Planks');
});

test('worlds are offered only when there is more than one, unnamed trees last', () => {
  const made = (id, worldName) => ({...tree(id, '1.12.2', 'MeatballCraft', 1), worldName});
  const trees = [made('a', undefined), made('b', 'Skyblock'), made('c', 'Base'), made('d', 'Skyblock'), made('e', null)];
  assert.deepEqual(worldChoices(trees), ['Base', 'Skyblock', NO_WORLD]);
  assert.deepEqual(worldChoices([made('a', 'Base')]), []);
  assert.deepEqual(treesOfWorld(trees, 'Skyblock').map(entry => entry.id), ['b', 'd']);
  assert.deepEqual(treesOfWorld(trees, NO_WORLD).map(entry => entry.id), ['a', 'e']);
  assert.equal(treesOfWorld(trees, null).length, 5);
});
