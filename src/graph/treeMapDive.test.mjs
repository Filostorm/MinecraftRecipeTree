import assert from 'node:assert/strict';
import test from 'node:test';
import {layoutTreeMap} from './treeMap.ts';
import {planDive, projected, rectBetween} from './treeMapDive.ts';

const tree = (id, inputs) => ({id, key: `item|${id}`, ...(inputs && {source: {inputs}})});
const branch = tree('branch', [tree('a'), tree('b'), tree('c')]);
const root = tree('root', [branch, tree('d'), tree('e')]);
const layout = focus => layoutTreeMap(focus, {width: 300, height: 400, sizeOf: () => 1});

test('a closer look and the way back are the same, seen from either end', () => {
  const [whole, part] = [layout(root), layout(branch)];
  const inward = planDive(whole, part);
  const outward = planDive(part, whole);
  assert.equal(inward.inward, true);
  assert.equal(outward.inward, false);
  assert.deepEqual({...inward, inward: null}, {...outward, inward: null});
  assert.deepEqual(inward.origins.map(({node}) => node.id), part.tiles.map(({node}) => node.id));
  assert.deepEqual(inward.others.map(({node}) => node.id).sort(), ['d', 'e']);
  const {entered} = inward;
  for (const {x, y, w, h} of inward.origins) {
    assert.ok(x >= entered.x && y >= entered.y);
    assert.ok(x + w <= entered.x + entered.w + 1e-9 && y + h <= entered.y + entered.h + 1e-9);
  }
});

test('there is no way between maps that have nothing in common', () => {
  const other = tree('other', [tree('x'), tree('y')]);
  assert.equal(planDive(layout(branch), layout(other)), null);
});

test('what is in one rectangle is stretched over another', () => {
  const from = {x: 10, y: 10, w: 20, h: 40};
  const to = {x: 0, y: 0, w: 200, h: 200};
  assert.deepEqual(projected(from, from, to), to);
  assert.deepEqual(projected({x: 20, y: 30, w: 10, h: 20}, from, to), {x: 100, y: 100, w: 100, h: 100});
  assert.deepEqual(rectBetween(from, to, 0.5), {x: 5, y: 5, w: 110, h: 120});
});
