import assert from 'node:assert/strict';
import test from 'node:test';
import {mapTouchHandlers} from './mapTouches.ts';
import {graphPinchZoomFactor} from './panGesture.ts';

/** Fingers on a map, and what the map was told about them. */
function mapUnderFingers({canDrag = true} = {}) {
  const told = [];
  let time = 0;
  const note = name => (...values) => told.push([name, ...values]);
  const touches = {
    tap: note('tap'),
    hold: note('hold'),
    pinch: note('pinch'),
    grab: note('grab'),
    ...(canDrag && {drag: {move: note('move'), release: note('release')}}),
  };
  const handlers = mapTouchHandlers(() => touches, () => time);
  const event = points => {
    const list = points.map(([x, y]) => ({locationX: x, locationY: y}));
    const [first] = list;
    return {
      nativeEvent: {touches: list, ...first, pageX: first?.locationX + 5, pageY: first?.locationY + 50},
    };
  };
  return {
    told,
    names: () => told.map(([name]) => name),
    down: (...points) => handlers.onResponderGrant(event(points)),
    move: (...points) => {
      time += 16;
      handlers.onResponderMove(event(points));
    },
    up: (x, y) => handlers.onResponderRelease({nativeEvent: {touches: [], locationX: x, locationY: y}}),
    lose: () => handlers.onResponderTerminate(event([[0, 0]])),
    mayBeTaken: () => handlers.onResponderTerminationRequest(event([[0, 0]])),
  };
}

test('a finger that hardly moves taps', () => {
  const map = mapUnderFingers();
  map.down([50, 60]);
  map.move([54, 63]);
  map.up(54, 63);
  assert.deepEqual(map.told.at(-1), ['tap', {x: 54, y: 63}]);
  assert.ok(!map.names().includes('move'));
});

test('a drag moves the map along without a jump, and lets go of it in motion', () => {
  const map = mapUnderFingers();
  map.down([0, 0]);
  assert.equal(map.mayBeTaken(), false);
  for (const x of [12, 20, 28, 36]) map.move([x, 0]);
  map.up(36, 0);
  const moved = map.told.filter(([name]) => name === 'move').reduce((sum, [, by]) => sum + by.x, 0);
  assert.equal(moved, 24);
  const [, speed] = map.told.at(-1);
  assert.equal(map.told.at(-1)[0], 'release');
  assert.ok(Math.abs(speed.x - 0.5) < 0.01, String(speed.x));
  assert.ok(!map.names().includes('tap'));
});

test('two fingers pinch around the middle between them', () => {
  const map = mapUnderFingers();
  map.down([100, 100]);
  map.move([100, 100], [200, 100]);
  map.move([90, 100], [210, 100]);
  const [, factor, middle] = map.told.find(([name]) => name === 'pinch');
  assert.ok(Math.abs(factor - graphPinchZoomFactor(120, 100)) < 1e-9);
  assert.deepEqual(middle, {x: 150, y: 100});
  // The one that is left does not drag the map to where it is.
  const before = map.told.length;
  map.move([210, 100]);
  assert.equal(map.told.length, before);
  map.up(210, 100);
  assert.ok(!map.names().includes('tap'));
});

test('holding still opens the menu, and letting go then does nothing', async t => {
  t.mock.timers.enable({apis: ['setTimeout']});
  const map = mapUnderFingers();
  map.down([30, 40]);
  t.mock.timers.tick(500);
  assert.deepEqual(map.told.at(-1), ['hold', {x: 30, y: 40}, {pageX: 35, pageY: 90}]);
  map.up(30, 40);
  assert.ok(!map.names().includes('tap'));
});

test('a map that is not dragged leaves one finger to the pages around it', () => {
  const map = mapUnderFingers({canDrag: false});
  map.down([0, 0]);
  map.move([30, 0]);
  assert.equal(map.mayBeTaken(), true);
  map.lose();
  assert.deepEqual(map.told, []);
  map.down([0, 0]);
  map.move([0, 0], [100, 0]);
  assert.equal(map.mayBeTaken(), false);
  map.lose();
  assert.deepEqual(map.told, [['grab', true], ['grab', false]]);
});
