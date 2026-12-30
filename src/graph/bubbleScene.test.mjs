import assert from 'node:assert/strict';
import test from 'node:test';
import {enlarged, isOutOfDate, sceneOf} from './bubbleScene.ts';

const ROOM = {width: 400, height: 600};
const CAMERA = {x: 0, y: 0, zoom: 1};
const LOOK = {name: 'Iron', value: '×4', fill: '#111111', ink: '#ffffff', iconKey: 'iron', open: 1, canOpen: true};
const bubble = (id, x, y, radius) => ({id, x, y, radius, isTravelling: false});
const scene = options =>
  sceneOf({
    placed: [],
    lookOf: () => LOOK,
    camera: CAMERA,
    room: ROOM,
    pixelRatio: 3,
    startOf: () => null,
    previous: null,
    ...options,
  });

test('the largest bubble comes first, and what is far off the screen is left out', () => {
  const placed = [bubble('small', 0, 0, 10), bubble('large', 80, 0, 50), bubble('far', 2000, 0, 50)];
  const {bubbles, isComplete} = scene({placed});
  assert.deepEqual(bubbles.map(({id}) => id), ['large', 'small']);
  assert.equal(isComplete, false);
  assert.deepEqual(bubbles[1].circle, {x: 200, y: 300, radius: 10});
});

test('a bubble knows where it came from on screen, unless it hardly moved', () => {
  const placed = [bubble('moved', 0, 0, 20), bubble('still', 100, 0, 20)];
  const from = {moved: bubble('moved', 50, -10, 10), still: bubble('still', 100.1, 0, 20)};
  const {bubbles} = scene({placed, camera: {x: 0, y: 0, zoom: 2}, startOf: id => from[id]});
  const startOf = id => bubbles.find(found => found.id === id).start;
  assert.deepEqual(startOf('moved'), {x: 100, y: -20, scale: 0.5});
  assert.equal(startOf('still'), null);
});

test('a new bubble grows out of nearly nothing, but never out of nothing at all', () => {
  const {bubbles} = scene({
    placed: [bubble('new', 0, 0, 20)],
    startOf: () => ({x: 5, y: 5, radius: 0}),
  });
  assert.ok(bubbles[0].start.scale > 0 && bubbles[0].start.scale < 0.01);
});

test('a bubble nothing has changed about is the same one, so that it is not drawn again', () => {
  const placed = [bubble('a', 0, 0, 20), bubble('b', 60, 0, 20)];
  const before = scene({placed});
  const after = scene({
    placed,
    previous: before,
    lookOf: id => (id === 'a' ? {...LOOK} : {...LOOK, value: '×5'}),
  });
  const of = ({bubbles}, id) => bubbles.find(found => found.id === id);
  assert.equal(of(after, 'a'), of(before, 'a'));
  assert.notEqual(of(after, 'b'), of(before, 'b'));
});

test('a bubble brought out of a crowd is large enough for its picture', () => {
  const [tiny, big] = scene({placed: [bubble('t', 0, 0, 3), bubble('b', 60, 0, 40)]}).bubbles.reverse();
  assert.equal(enlarged(tiny, 3).circle.radius, 13);
  assert.ok(enlarged(tiny, 3).content.icon);
  assert.equal(enlarged(big, 3), big);
});

test('another part of the map is laid out only once it comes into view', () => {
  const placed = [bubble('a', 0, 0, 20), bubble('far', 5000, 0, 20)];
  const laid = scene({placed});
  assert.equal(isOutOfDate(laid, {x: 100, y: 0, zoom: 1}, ROOM), false);
  assert.equal(isOutOfDate(laid, {x: 260, y: 0, zoom: 1}, ROOM), true);
  assert.equal(isOutOfDate(laid, {x: 0, y: 0, zoom: 0.4}, ROOM), true);
  const complete = scene({placed: placed.slice(0, 1)});
  assert.equal(isOutOfDate(complete, {x: 900, y: 0, zoom: 1}, ROOM), false);
});
