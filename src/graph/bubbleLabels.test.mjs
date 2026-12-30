import assert from 'node:assert/strict';
import test from 'node:test';
import {bubbleContent} from './bubbleLabels.ts';

const RADII = Array.from({length: 160}, (_, index) => 1 + index * 0.75);

test('nothing sticks out of the bubble, and nothing lies over the picture', () => {
  for (const pixelRatio of [1, 2, 3]) {
    for (const radius of RADII) {
      for (const length of [1, 3, 6, 9]) {
        const {icon, value, name} = bubbleContent(radius, {value: length, name: length * 3}, pixelRatio);
        for (const part of [value, name]) {
          if (!part) continue;
          for (const x of [part.x, part.x + part.w]) {
            for (const y of [part.y, part.y + part.h]) assert.ok(Math.hypot(x, y) <= radius);
          }
        }
        if (icon) assert.ok(Math.max(icon.w / 2, -icon.y) <= radius);
        if (value) assert.ok(value.y >= icon.y + icon.h - 1e-9);
        if (name) assert.ok(name.y >= value.y + value.h - 1e-9);
      }
    }
  }
});

test('a larger bubble says more', () => {
  const says = radius => {
    const {icon, value, name} = bubbleContent(radius, {value: 3, name: 12}, 2);
    return [icon, value, name].filter(Boolean).length;
  };
  assert.deepEqual([2, 8, 20, 48].map(says), [0, 1, 2, 3]);
});

test('a number that does not fit is left out rather than cut off', () => {
  const content = value => bubbleContent(18, {value, name: 10}, 2);
  assert.ok(content(2).value);
  assert.equal(content(9).value, null);
  assert.ok(content(9).icon);
});

test('a long number or name is written smaller where that makes it fit', () => {
  const sizes = (value, name) => {
    const content = bubbleContent(50, {value, name}, 2);
    return [content.value.size, content.name.size];
  };
  const [number, name] = sizes(3, 8);
  const [longNumber, longName] = sizes(10, 18);
  assert.ok(longNumber < number && longNumber >= 9);
  assert.ok(longName < name && longName >= 9);
});
