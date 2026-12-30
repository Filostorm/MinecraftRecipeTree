import assert from 'node:assert/strict';
import test from 'node:test';
import {layoutTreeMap} from './treeMap.ts';
import {drawTreeMap, ringsAround, shadeAround} from './treeMapDrawing.ts';

const tree = (id, inputs) => ({id, key: `item|${id}`, ...(inputs && {source: {inputs}})});
const root = tree('root', [
  tree('branch', [tree('red one'), tree('red two'), tree('blue one')]),
  tree('blue two'),
  tree('red three'),
]);
const map = layoutTreeMap(root, {width: 390, height: 600, sizeOf: () => 1});
const look = ({id}) => ({
  name: id,
  value: '×4',
  fill: id.startsWith('red') ? 'red' : 'blue',
  ink: 'white',
  iconKey: id,
});
const inks = {name: 'light', value: 'dim'};
const shapesIn = path => path.split('M').length - 1;

test('tiles of one colour are one path, and none is left out', () => {
  const {tiles} = drawTreeMap(map, look, 3, inks);
  assert.deepEqual(tiles.map(({fill, path}) => [fill, shapesIn(path)]).sort(), [
    ['blue', 2],
    ['red', 3],
  ]);
});

test('every tile with room shows its picture and number, the largest picture first', () => {
  const {pictures, texts} = drawTreeMap(map, look, 3, inks);
  const shown = new Set(pictures.map(({id}) => id));
  for (const {node} of map.tiles) assert.ok(shown.has(node.id), node.id);
  assert.deepEqual(pictures.map(({w}) => w), pictures.map(({w}) => w).sort((a, b) => b - a));
  assert.equal(new Set(texts.map(({id}) => id)).size, texts.length);
  assert.ok(texts.some(({text, color, isBold}) => text === '×4' && color === 'white' && isBold));
});

test('a named box is written in the colours of the page, not of its item', () => {
  const {boxes, texts} = drawTreeMap(map, look, 3, inks);
  assert.ok(boxes.some(({isNamed}) => isNamed));
  assert.equal(texts.find(({text}) => text === 'branch').color, 'light');
});

test('the shade has one hole for places within each other', () => {
  const outer = {x: 10, y: 10, w: 100, h: 100};
  const inner = {x: 20, y: 20, w: 10, h: 10};
  const apart = {x: 200, y: 10, w: 40, h: 40};
  assert.equal(shapesIn(shadeAround(map, [outer, inner, apart])), 3);
  assert.equal(shapesIn(ringsAround([outer, inner, apart], 1)), 3);
});
