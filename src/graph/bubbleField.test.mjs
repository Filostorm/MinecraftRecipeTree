import assert from 'node:assert/strict';
import test from 'node:test';
import {BubbleField, bubbleRadii} from './bubbleField.ts';

const ROOM = {width: 900, height: 600};
/** The goal, and so many items around it, some a few steps away. */
const tree = (count, sizeOf = index => 1 + ((index * 37) % 90)) => [
  {id: 'goal', size: 20},
  ...Array.from({length: count}, (_, index) => ({
    id: `item-${index}`,
    size: sizeOf(index),
    from: index < 6 ? 'goal' : `item-${Math.floor(index / 5)}`,
  })),
];
const shown = (bubbles, room = ROOM) => {
  const field = new BubbleField();
  field.show(bubbles, room);
  return field;
};
const settle = field => {
  let ticks = 1;
  while (field.tick() && ticks < 1000) ticks += 1;
  return ticks;
};
function worstOverlap(bubbles) {
  let worst = 0;
  bubbles.forEach((one, index) => {
    for (const other of bubbles.slice(index + 1)) {
      const apart = Math.hypot(one.x - other.x, one.y - other.y);
      worst = Math.max(worst, one.radius + other.radius - apart);
    }
  });
  return worst;
}
const distanceOf = ({x, y}) => Math.hypot(x, y);
const placesOf = field => field.bubbles.map(({id, x, y, radius}) => [id, x, y, radius]);

test('the area of a bubble is to scale', () => {
  const [one, two, hundred] = bubbleRadii([1, 2, 100], ROOM, 4);
  assert.ok(Math.abs(two ** 2 / one ** 2 - 2) < 1e-9);
  assert.ok(Math.abs(hundred ** 2 / one ** 2 - 100) < 1e-9);
});

test('a few bubbles are not blown up over the whole screen', () => {
  const [only] = bubbleRadii([1], ROOM, 30);
  assert.ok(only > 40 && only < 110, String(only));
  assert.ok(bubbleRadii([1], {width: 200, height: 160}, 30)[0] < 40);
});

for (const count of [0, 1, 5, 60, 800]) {
  test(`${count + 1} bubbles come to rest without overlapping, the largest in the middle`, () => {
    const field = shown(tree(count));
    const ticks = settle(field);
    assert.ok(ticks < 400, `${ticks} ticks`);
    const bySize = [...field.bubbles].sort((one, other) => other.radius - one.radius);
    assert.ok(distanceOf(bySize[0]) < bySize[0].radius, String(distanceOf(bySize[0])));
    const average = bubbles => bubbles.reduce((sum, each) => sum + distanceOf(each), 0) / bubbles.length;
    const third = Math.floor(bySize.length / 3);
    if (third > 0) assert.ok(average(bySize.slice(0, third)) < average(bySize.slice(-third)) * 0.75);
    assert.ok(worstOverlap(field.bubbles) <= 0, String(worstOverlap(field.bubbles)));
    const across = Math.max(...field.bubbles.map(({x, radius}) => Math.abs(x) + radius));
    const down = Math.max(...field.bubbles.map(({y, radius}) => Math.abs(y) + radius));
    assert.ok(across < ROOM.width * 0.6 && down < ROOM.height * 0.6, `${across} x ${down}`);
  });
}

test('a tall screen gets a tall map', () => {
  const field = shown(tree(300), {width: 360, height: 640});
  settle(field);
  const extent = axis => Math.max(...field.bubbles.map(each => Math.abs(each[axis]) + each.radius));
  assert.ok(extent('y') > extent('x') * 1.3);
});

test('the same tree always looks the same', () => {
  const [one, other] = [shown(tree(80)), shown(tree(80))];
  settle(one);
  settle(other);
  assert.deepEqual(placesOf(one), placesOf(other));
});

test('new bubbles come out of the one they belong to, and the others make room', () => {
  const field = shown(tree(20));
  settle(field);
  const before = new Map(field.bubbles.map(({id, x, y}) => [id, {x, y}]));
  const origin = before.get('item-3');
  field.show(
    [...tree(20), {id: 'new-0', size: 60, from: 'item-3'}, {id: 'new-1', size: 5, from: 'new-0'}],
    ROOM,
  );
  for (const id of ['new-0', 'new-1']) {
    const {x, y, radius} = field.find(id);
    assert.equal(radius, 0);
    assert.ok(Math.hypot(x - origin.x, y - origin.y) < 3);
  }
  assert.ok(settle(field) < 300);
  assert.ok(worstOverlap(field.bubbles) <= 0);
  const moved = [...before].map(([id, {x, y}]) => {
    const now = field.find(id);
    return Math.hypot(now.x - x, now.y - y);
  });
  assert.ok(Math.max(...moved) > 1);
  assert.ok(moved.reduce((sum, way) => sum + way, 0) / moved.length < 90);
});

test('a bubble grows and shrinks to its new size bit by bit', () => {
  const bubbles = [{id: 'goal', size: 4}, {id: 'a', size: 1, from: 'goal'}, {id: 'b', size: 50, from: 'goal'}];
  const field = shown(bubbles);
  settle(field);
  const before = field.find('a').radius;
  field.show([bubbles[0], {...bubbles[1], size: 25}, bubbles[2]], ROOM);
  field.tick();
  const first = field.find('a').radius;
  assert.ok(first > before);
  settle(field);
  const after = field.find('a').radius;
  assert.ok(after > first * 1.5);
  assert.ok(Math.abs(after ** 2 / field.find('b').radius ** 2 - 0.5) < 1e-6);
});

test('a bubble that becomes the largest goes to the middle, over the others', () => {
  const field = shown(tree(300));
  settle(field);
  const outermost = field.bubbles.reduce((far, each) =>
    distanceOf(each) > distanceOf(far) ? each : far,
  );
  const {id} = outermost;
  const wasAt = distanceOf(outermost);
  field.show(
    tree(300).map(bubble => (bubble.id === id ? {...bubble, size: 130} : bubble)),
    ROOM,
  );
  assert.equal(field.find(id).isTravelling, true);
  const steps = [];
  for (let last = wasAt; field.tick(); last = distanceOf(field.find(id))) {
    steps.push(Math.abs(distanceOf(field.find(id)) - last));
  }
  assert.ok(steps.length < 400, `${steps.length} ticks`);
  assert.ok(Math.max(...steps) < 12, `it jumped ${Math.max(...steps)}`);
  assert.equal(field.find(id).isTravelling, false);
  assert.ok(distanceOf(field.find(id)) < wasAt * 0.15, String(distanceOf(field.find(id))));
  assert.ok(worstOverlap(field.bubbles) <= 0);
});

test('a bubble that is gone shrinks away, and can come back', () => {
  const field = shown(tree(10));
  settle(field);
  field.show(tree(9), ROOM);
  assert.equal(field.find('item-9'), undefined);
  assert.deepEqual(
    field.departing.map(({id}) => id),
    ['item-9'],
  );
  settle(field);
  assert.equal(field.departing.length, 0);
  field.show(tree(10), ROOM);
  settle(field);
  assert.equal(field.bubbles.length, 11);
  assert.ok(worstOverlap(field.bubbles) <= 0);
});

test('showing the same again disturbs nothing', () => {
  const field = shown(tree(40));
  settle(field);
  const before = placesOf(field);
  field.show(tree(40), {...ROOM});
  assert.equal(field.tick(), false);
  assert.deepEqual(placesOf(field), before);
});

test('a lone bubble in the very middle gives way to a larger one', () => {
  const alone = [{id: 'goal', size: 1}];
  const joined = [...alone, {id: 'large', size: 9, from: 'goal'}];
  for (const comeToRest of [settle, field => field.settle()]) {
    const field = shown(alone);
    comeToRest(field);
    field.show(joined, ROOM);
    comeToRest(field);
    assert.equal(field.tick(), false);
    assert.ok(worstOverlap(field.bubbles) <= 0, String(worstOverlap(field.bubbles)));
    assert.ok(distanceOf(field.find('large')) < distanceOf(field.find('goal')));
  }
});

test('skipping the way there leads to much the same places', () => {
  const [seen, unseen] = [shown(tree(300)), shown(tree(300))];
  settle(seen);
  unseen.settle();
  const largest = seen.bubbles.reduce((most, {radius}) => Math.max(most, radius), 0);
  const apart = seen.bubbles.map(({id, x, y}) => {
    const other = unseen.find(id);
    return Math.hypot(x - other.x, y - other.y);
  });
  const average = apart.reduce((sum, each) => sum + each, 0) / apart.length;
  assert.ok(average < largest, `${average} against a radius of ${largest}`);
});

test('whoever wants no movement gets the end of it at once', () => {
  const field = shown(tree(60));
  field.settle();
  assert.equal(field.tick(), false);
  assert.ok(worstOverlap(field.bubbles) <= 0);
  field.show(tree(61), ROOM);
  field.settle();
  assert.ok(field.find('item-60').radius > 1);
  assert.ok(worstOverlap(field.bubbles) <= 0);
});

test('bubbles with a line between them come to lie closer, the largest still in the middle', () => {
  const room = {width: 370, height: 540};
  const bubbles = Array.from({length: 31}, (_, index) => ({
    id: `b${index}`,
    size: index === 0 ? 3 : 1,
    ...(index > 0 ? {from: 'b0'} : {}),
  }));
  // A chain that has nothing to do with the order they are placed in.
  const ties = bubbles
    .slice(1)
    .map((_, index) => ({into: `b${1 + ((index * 7) % 30)}`, from: `b${1 + ((index * 7 + 7) % 30)}`}));
  const lengthWith = given => {
    const field = new BubbleField();
    field.show(bubbles, room, given);
    assert.ok(
      field.bubbles.every(({radius}) => radius === 0),
      'they still grow from nothing',
    );
    field.settle();
    const {x, y} = field.find('b0');
    assert.ok(Math.hypot(x, y) < 40);
    return ties.reduce((sum, {into, from}) => {
      const [one, other] = [field.find(into), field.find(from)];
      return sum + Math.hypot(one.x - other.x, one.y - other.y);
    }, 0);
  };
  const [loose, tied] = [lengthWith([]), lengthWith(ties)];
  assert.ok(tied < loose * 0.6, `${tied} is not much shorter than ${loose}`);
});

test('a map that changes its shape while it opens starts over', () => {
  const bubbles = Array.from({length: 20}, (_, index) => ({id: `b${index}`, size: 20 - index}));
  const [tall, wide] = [{width: 370, height: 540}, {width: 900, height: 540}];
  const placesIn = rooms => {
    const field = new BubbleField();
    for (const room of rooms) {
      field.show(bubbles, room);
      field.tick();
    }
    field.settle();
    return field.bubbles.map(({x, y}) => [Math.round(x), Math.round(y)]);
  };
  assert.deepEqual(placesIn([wide, tall]), placesIn([tall]));
});
