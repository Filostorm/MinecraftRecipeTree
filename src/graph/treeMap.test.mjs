import assert from 'node:assert/strict';
import test from 'node:test';
import {
  boxToEnter,
  closerLook,
  endsOf,
  layoutTreeMap,
  mapPlaces,
  spotAt,
  spotNode,
  squarify,
} from './treeMap.ts';

/** An item, and what it is made from. Amounts go by the number after the colon in the id. */
function tree(id, inputs) {
  return {id, key: `item|${id}`, ...(inputs ? {source: {inputs}} : {})};
}
const sizeOf = node => Number(node.id.split(':')[1] ?? 1);
const areaOf = rect => rect.w * rect.h;
const near = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not about ${expected}`);

/** A repeatable tree of a few hundred items with branches of every size. */
function randomTree(seed) {
  let state = seed;
  const random = () => {
    state = (state * 48271) % 2147483647;
    return state / 2147483647;
  };
  let count = 0;
  const grow = depth => {
    const id = `n${(count += 1)}:${1 + Math.floor(random() ** 6 * 90)}`;
    if (depth > 9 || count > 400 || random() < (depth < 2 ? 0 : 0.45)) return tree(id);
    return tree(
      id,
      Array.from({length: 1 + Math.floor(random() * 6)}, () => grow(depth + 1)),
    );
  };
  return grow(0);
}

test('a rectangle is split in proportion, into parts that are close to squares', () => {
  const area = {x: 10, y: 20, w: 600, h: 400};
  const weights = [6, 6, 4, 3, 2, 2, 1];
  const parts = squarify(weights, area);
  weights.forEach((weight, index) => near(areaOf(parts[index]), (areaOf(area) * weight) / 24));
  for (const {x, y, w, h} of parts) {
    assert.ok(x >= 10 && y >= 20 && x + w <= 610 + 1e-6 && y + h <= 420 + 1e-6);
    assert.ok(Math.max(w / h, h / w) < 3);
  }
});

test('a recipe that takes two of one thing and one of another is drawn two to one', () => {
  const map = layoutTreeMap(tree('root', [tree('a:1'), tree('b:2')]), {width: 300, height: 200, sizeOf});
  assert.deepEqual(map.tiles.map(tile => tile.node.id), ['b:2', 'a:1']);
  near(areaOf(map.tiles[0]) / areaOf(map.tiles[1]), 2);
  assert.equal(map.boxes.length, 0);
});

test('every end of the tree is on the map once, inside the boxes of what it goes into', () => {
  for (const seed of [3, 17, 2024]) {
    const root = randomTree(seed);
    const map = layoutTreeMap(root, {width: 900, height: 600, sizeOf});
    assert.deepEqual(
      map.tiles.map(tile => tile.node.id).sort(),
      endsOf(root).map(node => node.id).sort(),
    );
    const inside = (inner, outer) =>
      inner.x >= outer.x - 1e-6 &&
      inner.y >= outer.y - 1e-6 &&
      inner.x + inner.w <= outer.x + outer.w + 1e-6 &&
      inner.y + inner.h <= outer.y + outer.h + 1e-6;
    const whole = {x: 0, y: 0, w: 900, h: 600};
    map.boxes.forEach((box, index) => {
      assert.ok(box.parent < index);
      assert.ok(inside(box, box.parent < 0 ? whole : map.boxes[box.parent]));
      const contents = map.tiles.slice(box.firstTile, box.endTile);
      assert.deepEqual(
        contents.map(tile => tile.node.id).sort(),
        endsOf(box.trunk[0]).map(node => node.id).sort(),
      );
      for (const tile of contents) assert.ok(inside(tile, box));
    });
    for (const tile of map.tiles) {
      assert.ok(inside(tile, tile.box < 0 ? whole : map.boxes[tile.box]));
    }
  }
});

test('no two tiles overlap', () => {
  const {tiles} = layoutTreeMap(randomTree(7), {width: 390, height: 480, sizeOf});
  tiles.forEach((left, index) => {
    for (const right of tiles.slice(index + 1)) {
      const w = Math.min(left.x + left.w, right.x + right.w) - Math.max(left.x, right.x);
      const h = Math.min(left.y + left.h, right.y + right.h) - Math.max(left.y, right.y);
      assert.ok(w < 1e-6 || h < 1e-6, `${left.node.id} covers ${right.node.id}`);
    }
  });
});

test('a long trunk shares one box instead of a frame for every step of it', () => {
  const core = tree('core', Array.from({length: 40}, (_, index) => tree(`ore${index}:10`)));
  let root = core;
  for (let step = 0; step < 12; step += 1) root = tree(`step${step}`, [root, tree(`side${step}:1`)]);
  const map = layoutTreeMap(tree('top', [root, tree('else:900')]), {width: 900, height: 600, sizeOf});
  assert.equal(map.boxes.length, 1);
  assert.deepEqual(
    map.boxes[0].trunk.map(node => node.id),
    [...Array.from({length: 12}, (_, index) => `step${11 - index}`), 'core'],
  );
  // What joins it on the way is a place one can see, not a hairline.
  for (const tile of map.tiles) assert.ok(Math.min(tile.w, tile.h) > 8, tile.node.id);
  const places = mapPlaces(map);
  assert.equal(places.get('core'), map.boxes[0]);
  assert.equal(places.get('step4'), map.boxes[0]);
  assert.equal(places.get('side4:1').node.id, 'side4:1');
});

test('a branch that is folded away in the tree is on the map all the same', () => {
  const folded = {id: 'folded', key: 'item|f', collapsedSource: {inputs: [tree('a'), tree('b')]}};
  const root = tree('root', [folded, tree('c')]);
  assert.deepEqual(endsOf(root).map(node => node.id), ['a', 'b', 'c']);
  const map = layoutTreeMap(root, {width: 400, height: 300});
  assert.deepEqual(map.tiles.map(tile => tile.node.id).sort(), ['a', 'b', 'c']);
});

test('an item with nothing below it fills the map', () => {
  const map = layoutTreeMap(tree('alone'), {width: 400, height: 300});
  assert.deepEqual({...map.tiles[0], node: 'alone'}, {
    x: 0,
    y: 0,
    w: 400,
    h: 300,
    node: 'alone',
    box: -1,
  });
});

test('pointing at the map finds the tile, or the box when the tile is too small to pick', () => {
  const crowd = tree('crowd', Array.from({length: 60}, (_, index) => tree(`c${index}`)));
  const root = tree('root', [tree('half', [crowd, tree('big:60')]), tree('other:120')]);
  const map = layoutTreeMap(root, {width: 640, height: 480, sizeOf});
  const other = map.tiles.find(tile => tile.node.id === 'other:120');
  const small = map.tiles.find(tile => tile.node.id === 'c12');
  const middle = rect => [rect.x + rect.w / 2, rect.y + rect.h / 2];

  const onOther = spotAt(map, ...middle(other), 22);
  assert.equal(spotNode(map, onOther).id, 'other:120');
  assert.equal(boxToEnter(map, onOther), -1);

  assert.equal(spotNode(map, spotAt(map, ...middle(small))).id, 'c12');
  const touched = spotAt(map, ...middle(small), 40);
  assert.equal(touched.tile, -1);
  assert.equal(spotNode(map, touched).id, 'crowd');
  // Going in takes the outermost step first.
  assert.equal(map.boxes[boxToEnter(map, touched)].trunk[0].id, 'half');
  assert.equal(spotAt(map, -5, 10), null);
});

test('a closer look at an item is at the box it lies in, or the one it runs through', () => {
  const few = [tree('a:4'), tree('b:4'), tree('c:4')];
  const inner = tree('inner', few);
  const root = tree('root', [inner, tree('d:4'), tree('e:4')]);
  const map = layoutTreeMap(root, {width: 600, height: 600, sizeOf});
  assert.equal(closerLook(map, 'a:4'), inner);
  assert.equal(closerLook(map, 'inner'), inner);
  assert.equal(closerLook(map, 'd:4'), null);
  assert.equal(closerLook(map, 'nowhere'), null);
});
