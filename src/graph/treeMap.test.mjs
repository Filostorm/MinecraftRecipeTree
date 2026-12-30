import assert from 'node:assert/strict';
import test from 'node:test';
import {endsOf, partsOf} from './treeMap.ts';

const item = (id, inputs, field = 'source') => ({
  id,
  key: `item|${id}`,
  ...(inputs ? {[field]: {inputs}} : {}),
});

test('what there is to get is everything with nothing below it, in tree order', () => {
  const root = item('root', [item('a'), item('made', [item('b'), item('c')]), item('d')]);
  assert.deepEqual(endsOf(root).map(node => node.id), ['a', 'b', 'c', 'd']);
  assert.deepEqual(endsOf(item('alone')).map(node => node.id), ['alone']);
});

test('a folded branch still counts for what it is made from', () => {
  const folded = item('folded', [item('a'), item('b')], 'collapsedSource');
  assert.deepEqual(partsOf(folded).map(node => node.id), ['a', 'b']);
  assert.deepEqual(endsOf(item('root', [folded])).map(node => node.id), ['a', 'b']);
});
