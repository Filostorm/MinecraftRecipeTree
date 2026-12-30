import assert from 'node:assert/strict';
import test from 'node:test';
import {
  bubbleAt,
  fittingCamera,
  pannedBy,
  RovingCamera,
  toScreen,
  toWorld,
  zoomedAt,
} from './bubbleCamera.ts';

const ROOM = {width: 800, height: 600};
const bubble = (id, x, y, radius) => ({id, x, y, radius});
const near = (actual, expected) => {
  assert.ok(Math.abs(actual.x - expected.x) < 1e-6 && Math.abs(actual.y - expected.y) < 1e-6);
};

test('everything is in view, and a few bubbles are not blown up', () => {
  const bubbles = [bubble('a', -900, 0, 100), bubble('b', 700, 300, 60)];
  const camera = fittingCamera(bubbles, ROOM);
  for (const {x, y, radius} of bubbles) {
    const {x: across, y: down} = toScreen({x, y}, camera, ROOM);
    const shown = radius * camera.zoom;
    assert.ok(across - shown >= 0 && across + shown <= ROOM.width);
    assert.ok(down - shown >= 0 && down + shown <= ROOM.height);
  }
  assert.equal(fittingCamera([bubble('a', 0, 0, 20)], ROOM).zoom, 1);
  assert.deepEqual(fittingCamera([], ROOM), {x: 0, y: 0, zoom: 1});
});

test('a point on screen and its place in the map go both ways', () => {
  const camera = {x: 40, y: -20, zoom: 2.5};
  near(toWorld(toScreen({x: 7, y: 9}, camera, ROOM), camera, ROOM), {x: 7, y: 9});
});

test('what is under the pointer stays under it while zooming', () => {
  const camera = {x: 40, y: -20, zoom: 1};
  const point = {x: 620, y: 110};
  const held = toWorld(point, camera, ROOM);
  for (const factor of [1.4, 0.7, 50, 0.001]) {
    near(toWorld(point, zoomedAt(camera, factor, point, ROOM, 3), ROOM), held);
  }
});

test('zooming ends where the smallest bubble can be read, and where everything is small', () => {
  const camera = {x: 0, y: 0, zoom: 1};
  const middle = {x: 400, y: 300};
  assert.ok(zoomedAt(camera, 1e6, middle, ROOM, 2).zoom * 2 >= 31);
  assert.ok(zoomedAt(camera, 1e6, middle, ROOM, 60).zoom >= 2);
  assert.ok(zoomedAt(camera, 1e-6, middle, ROOM, 2).zoom > 0.2);
});

test('the map cannot be pushed off the screen', () => {
  const bubbles = [bubble('a', 0, 0, 50), bubble('b', 200, 80, 20)];
  const camera = pannedBy({x: 0, y: 0, zoom: 2}, {x: -100, y: 40}, bubbles);
  assert.deepEqual([camera.x, camera.y], [50, -20]);
  const pushed = pannedBy(camera, {x: -1e5, y: -1e5}, bubbles);
  assert.deepEqual([pushed.x, pushed.y], [220, 100]);
});

test('a tap finds the bubble under it, or the closest one a finger could mean', () => {
  const bubbles = [bubble('large', 0, 0, 50), bubble('speck', 80, 0, 2)];
  const camera = {x: 0, y: 0, zoom: 1};
  const at = (x, y, reach, zoom = 1) =>
    bubbleAt(bubbles, toScreen({x, y}, {...camera, zoom}, ROOM), {...camera, zoom}, ROOM, reach)?.id;
  assert.equal(at(30, 20, 3), 'large');
  assert.equal(at(80, 0, 3), 'speck');
  assert.equal(at(72, 0, 3), undefined);
  assert.equal(at(72, 0, 22), 'speck');
  assert.equal(at(56, 0, 22), 'large');
  assert.equal(at(72, 0, 22, 4), undefined);
  assert.equal(at(300, 200, 22), undefined);
});

/** A camera above a few bubbles, and whether it keeps them all in view by itself. */
function rovingOver(bubbles) {
  const camera = new RovingCamera(() => bubbles);
  camera.room = ROOM;
  camera.arrive();
  const follows = [];
  camera.onFollowChange = isFollowing => follows.push(isFollowing);
  const settle = () => {
    let ticks = 0;
    while (camera.tick() && ticks < 1000) ticks += 1;
    return ticks;
  };
  return {camera, follows, settle};
}

test('the camera keeps everything in view until someone looks around, and again after Fit', () => {
  const bubbles = [bubble('a', -900, 0, 100), bubble('b', 700, 300, 60)];
  const {camera, follows, settle} = rovingOver(bubbles);
  const all = camera.view;
  assert.deepEqual(all, fittingCamera(bubbles, ROOM));
  bubbles.push(bubble('c', 0, 2000, 80));
  settle();
  assert.deepEqual(camera.view, fittingCamera(bubbles, ROOM));

  camera.zoomBy(3, {x: 400, y: 300});
  assert.deepEqual(follows, [false]);
  const own = camera.view;
  assert.equal(camera.tick(), false);
  assert.equal(camera.view, own);
  camera.fit();
  assert.deepEqual(follows, [false, true]);
  assert.deepEqual(camera.aim, fittingCamera(bubbles, ROOM));
  assert.ok(settle() < 120);
  assert.deepEqual(camera.view, camera.aim);
});

test('a map let go in motion glides on and comes to rest, unless a finger stops it', () => {
  const {camera, settle} = rovingOver([bubble('a', -900, 0, 100), bubble('b', 900, 0, 100)]);
  camera.zoomBy(4, {x: 400, y: 300});
  const start = camera.view.x;
  camera.glide({x: -0.5, y: 0});
  const ticks = settle();
  assert.ok(ticks > 20 && ticks < 200, String(ticks));
  assert.ok(camera.view.x > start);
  camera.glide({x: -0.5, y: 0});
  camera.panBy({x: 0, y: 0});
  assert.equal(camera.tick(), false);
});

test('a bubble chosen elsewhere is brought into view, one in plain sight is left alone', () => {
  const bubbles = [bubble('a', -900, 0, 100), bubble('speck', 900, 0, 2)];
  const {camera, settle} = rovingOver(bubbles);
  const before = camera.view;
  camera.reveal(bubbles[0], ROOM.height);
  assert.equal(camera.tick(), false);
  assert.deepEqual(camera.view, before);
  camera.reveal(bubbles[1], ROOM.height / 2);
  settle();
  near(toScreen(bubbles[1], camera.view, ROOM), {x: 400, y: 150});
  assert.ok(bubbles[1].radius * camera.view.zoom >= 26);
});

test('a bubble makes way for what covers the map, and goes back once that is gone', () => {
  const bubbles = [bubble('a', 0, -250, 60), bubble('b', 0, 250, 60), bubble('huge', 0, 0, 180)];
  const {camera, settle} = rovingOver(bubbles);
  const everything = camera.view;
  const clearHeight = ROOM.height * 0.4;

  camera.reveal(bubbles[1], clearHeight, 0);
  settle();
  near(toScreen(bubbles[1], camera.view, ROOM), {x: 400, y: clearHeight / 2});
  assert.equal(camera.view.zoom, everything.zoom, 'one that was tapped keeps its size');
  camera.reveal(bubbles[2], clearHeight, 0);
  settle();
  assert.ok(bubbles[2].radius * camera.view.zoom < clearHeight / 2, 'too large a one shrinks');
  camera.release();
  settle();
  assert.deepEqual(camera.view, everything);

  camera.reveal(bubbles[1], clearHeight, 0);
  settle();
  camera.panBy({x: 5, y: 0});
  const moved = camera.view;
  camera.release();
  settle();
  assert.deepEqual(camera.view, moved, 'it stays where somebody put it');
});
