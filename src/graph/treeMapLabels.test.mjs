import assert from 'node:assert/strict';
import test from 'node:test';
import {
  crispIconSide,
  smallestPictureTile,
} from './treeMapLabels.ts';

test('pixel art is drawn in whole steps', () => {
  assert.equal(crispIconSide(40, 1), 32);
  assert.equal(crispIconSide(40, 2), 40);
  assert.equal(crispIconSide(30, 1), 24);
  assert.equal(crispIconSide(10, 1), 10);
  assert.ok(smallestPictureTile(2) < smallestPictureTile(1));
});
