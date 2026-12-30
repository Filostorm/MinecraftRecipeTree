import assert from 'node:assert/strict';
import test from 'node:test';
import {makeRoot} from './model.ts';
import {rebuildTree} from './treeRebuild.ts';

const step = (path, itemKey, extra = {}) => ({path, itemKey, ...extra});
const keys = selections => selections.map(({itemKey}) => itemKey);

/** Gives a node the ingredients a small made-up pack lists for its item. */
function restoreFrom(pack) {
  return (node, selection) => {
    if (selection.deferred) return;
    const inputs = pack[node.key];
    if (!inputs) throw new Error(`No recipe for ${node.key}.`);
    const ancestors = [...node.ancestors, node.key];
    node.source = {
      id: `${node.id}.s`,
      kind: 'recipe',
      inputs: inputs.map((key, index) => ({
        id: `${node.id}.s.${index}`,
        key,
        ancestors,
        cyclic: ancestors.includes(key),
      })),
    };
  };
}

test('a choice that is gone takes only its own branch along', () => {
  const root = makeRoot('root');
  const {restored, skipped} = rebuildTree(
    root,
    [
      step([], 'root'),
      step([0], 'missing'),
      step([0, 0], 'orphan'),
      step([0, 0, 0], 'orphan-child'),
      step([1], 'sibling'),
      step([1, 0], 'leaf'),
    ],
    restoreFrom({root: ['missing', 'sibling'], sibling: ['leaf'], leaf: []}),
  );
  assert.deepEqual(keys(restored), ['root', 'sibling', 'leaf']);
  assert.deepEqual(
    skipped.map(({selection, reason, error}) => [selection.itemKey, reason, error?.message]),
    [
      ['missing', 'unavailable', 'No recipe for missing.'],
      ['orphan', 'dependent', undefined],
      ['orphan-child', 'dependent', undefined],
    ],
  );
  assert.equal(root.source.inputs[1].source.inputs[0].source.kind, 'recipe');
});

test('finds an ingredient that moved, unless two places could be meant', () => {
  const pack = {root: ['kept', 'twice', 'twice'], kept: [], twice: []};
  const root = makeRoot('root');
  const {restored, skipped} = rebuildTree(
    root,
    [step([], 'root'), step([3], 'kept'), step([4], 'twice'), step([2], 'twice')],
    restoreFrom(pack),
  );
  assert.deepEqual(keys(restored), ['root', 'kept', 'twice']);
  assert.ok(root.source.inputs[0].source);
  assert.ok(root.source.inputs[2].source);
  assert.match(skipped[0].error.message, /no longer has one clear place for this item/u);
});

test('refuses the wrong root, repeated places and items that make themselves', () => {
  const pack = {root: ['loop'], loop: ['root']};
  const wrongRoot = rebuildTree(makeRoot('other'), [step([], 'root')], restoreFrom(pack));
  assert.match(wrongRoot.skipped[0].error.message, /not the item the tree starts with/u);

  const {restored, skipped} = rebuildTree(
    makeRoot('root'),
    [step([], 'root'), step([], 'root'), step([0], 'loop'), step([0, 0], 'root')],
    restoreFrom(pack),
  );
  assert.deepEqual(keys(restored), ['root', 'loop']);
  assert.deepEqual(skipped.map(({reason}) => reason), ['duplicate', 'unavailable']);
  assert.match(skipped[1].error.message, /already being made further up/u);
});

test('rebuilds folded branches completely, and gives deferred places no children', () => {
  const root = makeRoot('root');
  const {restored, skipped} = rebuildTree(
    root,
    [
      step([], 'root'),
      step([0], 'folded', {collapsed: true}),
      step([0, 0], 'inside'),
      step([1], 'shown-elsewhere', {deferred: true}),
      step([1, 0], 'inside'),
    ],
    restoreFrom({root: ['folded', 'shown-elsewhere'], folded: ['inside'], inside: []}),
  );
  assert.equal(restored.length, 4);
  assert.deepEqual(skipped.map(({reason}) => reason), ['dependent']);
  const [folded] = root.source.inputs;
  assert.equal(folded.source, undefined);
  assert.ok(folded.collapsedSource.inputs[0].source);
});
