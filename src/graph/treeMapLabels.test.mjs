import assert from 'node:assert/strict';
import test from 'node:test';
import {
  crispIconSide,
  headerContent,
  smallestPictureTile,
  tileContent,
} from './treeMapLabels.ts';

const tile = (w, h) => ({x: 0, y: 0, w, h});
const inside = (part, whole) =>
  part.x >= whole.x &&
  part.y >= whole.y &&
  part.x + part.w <= whole.x + whole.w &&
  part.y + part.h <= whole.y + whole.h;

test('a tile shows more the more room it has', () => {
  const shows = (w, h) => {
    const {icon, value, name} = tileContent(tile(w, h), 4, 2);
    return [icon && 'icon', value && 'value', name && 'name'].filter(Boolean).join(' ');
  };
  assert.equal(shows(5, 30), '');
  assert.equal(shows(14, 14), 'icon');
  assert.equal(shows(34, 40), 'icon value');
  assert.equal(shows(80, 80), 'icon value name');
});

test('everything stays inside the tile, whatever its shape', () => {
  for (const [w, h] of [[14, 14], [34, 40], [80, 80], [300, 40], [300, 90], [40, 300], [900, 600], [60, 15]]) {
    for (const length of [2, 5, 9]) {
      const {icon, value, name} = tileContent(tile(w, h), length, 2);
      for (const part of [icon, value, name]) {
        if (part) assert.ok(inside(part, tile(w, h)), `${w}×${h} with ${length} characters`);
      }
    }
  }
});

test('a number is shown whole or not at all', () => {
  assert.ok(tileContent(tile(30, 44), 2, 2).value);
  assert.equal(tileContent(tile(30, 44), 7, 2).value, null);
  // Without it, the picture has the tile to itself and sits in the middle.
  const {icon} = tileContent(tile(30, 44), 7, 2);
  assert.equal(icon.y + icon.h / 2, 22);
});

test('a box keeps its name when there is only room for one of the two', () => {
  const header = w => headerContent({x: 0, y: 0, w, h: 80, header: 20}, 5, 2);
  assert.ok(header(200).name && header(200).value);
  assert.ok(header(90).name);
  assert.equal(header(90).value, null);
});

test('pixel art is drawn in whole steps', () => {
  assert.equal(crispIconSide(40, 1), 32);
  assert.equal(crispIconSide(40, 2), 40);
  assert.equal(crispIconSide(30, 1), 24);
  assert.equal(crispIconSide(10, 1), 10);
  assert.ok(smallestPictureTile(2) < smallestPictureTile(1));
});
