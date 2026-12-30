import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GRAPH_START_SCALE,
  MAX_AUTOMATIC_GRAPH_SCALE,
  automaticGraphFitScale,
  graphFitTransform,
} from './fitScale.ts';

test('automatic graph fit never fractionally enlarges pixel art', () => {
  assert.equal(MAX_AUTOMATIC_GRAPH_SCALE, 1);
  assert.equal(automaticGraphFitScale(1000, 800, 172, 58), 1);
});

test('automatic graph fit fractionally reduces only oversized graphs', () => {
  assert.equal(automaticGraphFitScale(300, 240, 480, 360), 0.5);
  assert.throws(() => automaticGraphFitScale(0, 240, 480, 360), /positive finite/);
});

test('a tree that fits is shown in the middle, wherever it starts', () => {
  assert.deepEqual(
    graphFitTransform({w: 400, h: 300}, {minX: 0, minY: 0, maxX: 200, maxY: 100}, {x: 0, y: 0}),
    {x: 100, y: 100, scale: 1},
  );
});

test('a tree far too wide starts at its first recipe, at the top of the screen', () => {
  const start = {x: 90_000, y: 40};
  const {x, y, scale} = graphFitTransform(
    {w: 400, h: 700},
    {minX: 0, minY: 0, maxX: 400_000, maxY: 3_400},
    start,
  );
  assert.equal(scale, GRAPH_START_SCALE);
  assert.equal(start.x * scale + x, 200);
  assert.equal(y, 30, 'nothing but a margin above it');
});

test('a tree far too large all round starts in the middle of the screen', () => {
  const {x, y, scale} = graphFitTransform(
    {w: 400, h: 700},
    {minX: -9_000, minY: -8_000, maxX: 9_500, maxY: 8_000},
    {x: 0, y: 0},
  );
  assert.deepEqual({x, y, scale}, {x: 200, y: 350, scale: GRAPH_START_SCALE});
});
