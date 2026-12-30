import assert from 'node:assert/strict';
import test from 'node:test';
import {
  heatAmount,
  heatColor,
  heatPalette,
  heatScaleFor,
  heatStep,
  heatStepLabel,
  tileSizeFor,
} from './treeMapHeat.ts';

const ratio = (amounts, large, small) => {
  const size = tileSizeFor(amounts);
  return size(large) / size(small);
};

test('tiles are drawn in proportion while nothing is needed a hundred times more', () => {
  assert.equal(ratio([2, 1], 2, 1), 2);
  assert.equal(ratio([1000, 4000], 4000, 1000), 4);
  assert.equal(ratio([1, 7, 100], 100, 1), 100);
  assert.equal(ratio([1, 7, 100], 7, 1), 7);
});

test('a larger spread grows more slowly instead of being cut off', () => {
  const amounts = [1, 2, 4000, 100_000, 270_000_000];
  assert.ok(Math.abs(ratio(amounts, 270_000_000, 1) - 100) < 1e-6);
  const sizes = amounts.map(tileSizeFor(amounts));
  // Every step up still shows, and none of them more than it would in proportion.
  for (let index = 1; index < sizes.length; index += 1) {
    assert.ok(sizes[index] > sizes[index - 1]);
    assert.ok(sizes[index] / sizes[index - 1] < amounts[index] / amounts[index - 1]);
  }
  // Ten times more is the same step in size wherever it starts.
  const size = tileSizeFor(amounts);
  assert.ok(Math.abs(size(1000) / size(100) - size(100_000) / size(10_000)) < 1e-9);
});

test('what has no amount, or needs none, gets the smallest tile', () => {
  const size = tileSizeFor([0, 5, 40]);
  assert.equal(size(null), 1);
  assert.equal(size(0), 1);
  assert.equal(size(40), 40);
  assert.equal(tileSizeFor([])(null), 1);
  assert.equal(tileSizeFor([0, 0])(0), 1);
});

const times = (count, uses) => Array.from({length: count}, () => uses);
const labels = scale => scale.steps.map((_least, step) => heatStepLabel(scale, step)).join(' ');

test('the scale is only as steep as it takes to keep the hottest colour rare', () => {
  assert.equal(labels(heatScaleFor([...times(18, 1), 4, 7])), '1 2 3 4 5 6 7');
  assert.equal(labels(heatScaleFor([...times(80, 1), ...times(20, 9)])), '1 2 3 4 6 8+');
  assert.equal(labels(heatScaleFor([...times(80, 1), ...times(20, 30)])), '1 2 4 8 15 25+');
  assert.equal(labels(heatScaleFor([...times(80, 1), ...times(20, 200)])), '1 3 8 20 50 120+');
  // Nothing is steep enough to make the top rare here, so it takes the steepest there is.
  assert.equal(labels(heatScaleFor(times(10, 90_000))), '1 5 25 100 500 2,000 10,000+');
});

test('the scale has no steps that nothing reaches', () => {
  assert.equal(labels(heatScaleFor([1, 1, 3, 2])), '1 2 3');
  assert.equal(labels(heatScaleFor([1, 1])), '1');
  assert.equal(labels(heatScaleFor([])), '1');
});

test('a number of uses belongs to the highest step it reaches', () => {
  const scale = {steps: [1, 2, 4, 8, 15, 25, 40], most: 105};
  assert.deepEqual(
    [1, 2, 3, 4, 14, 15, 39, 40, 105].map(uses => heatStep(scale, uses)),
    [0, 1, 1, 2, 3, 4, 5, 6, 6],
  );
});

test('a short scale runs from the coldest colour to the hottest too', () => {
  const palette = heatPalette(false);
  const colors = steps =>
    steps.map((_least, step) => palette.steps.indexOf(heatColor(palette, {steps, most: 9}, step).fill));
  assert.deepEqual(colors([1, 2, 3]), [0, 3, 6]);
  assert.deepEqual(colors([1, 2, 4, 8, 15, 25, 40]), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(colors([1]), [0]);
});

test('a bucket of a fluid counts like one item', () => {
  assert.equal(heatAmount('fluid|fluid:water', 4000), 4);
  assert.equal(heatAmount('item|minecraft:stone', 4000), 4000);
  assert.equal(heatAmount('fluid|fluid:water', null), null);
});

test('both themes have a colour and an ink for every step', () => {
  for (const light of [false, true]) {
    const palette = heatPalette(light);
    assert.equal(palette.steps.length, 7);
    assert.equal(palette.ink.length, 7);
    assert.equal(new Set(palette.steps).size, 7);
  }
});
