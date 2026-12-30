import assert from 'node:assert/strict';
import test from 'node:test';
import {
  badgeOn,
  broughtOut,
  companyOf,
  grownBubbles,
  insideOf,
  lineBetween,
  linksOf,
  strengthOfOthers,
  TickClock,
} from './bubbleStage.ts';

const LINKS = [
  {into: 'gear', from: 'iron'},
  {into: 'machine', from: 'gear'},
  {into: 'machine', from: 'wood'},
];

test('an item is brought out with what it is made from and what it goes into', () => {
  assert.deepEqual([...companyOf(LINKS, 'gear')].sort(), ['gear', 'iron', 'machine']);
  assert.deepEqual([...companyOf(LINKS, 'alone')], ['alone']);
  assert.equal(companyOf(LINKS, null).size, 0);
  assert.equal(linksOf(LINKS, 'wood').length, 1);
  assert.equal(linksOf(LINKS, null).length, 0);
});

test('the others only step back in a crowd', () => {
  assert.equal(strengthOfOthers(8), 1);
  assert.ok(strengthOfOthers(30) < 1);
  assert.ok(strengthOfOthers(500) < strengthOfOthers(30));
});

test('a line runs from edge to edge, and there is none between bubbles that touch', () => {
  const one = {x: 0, y: 0, radius: 10};
  const line = lineBetween(one, {x: 30, y: 40, radius: 15});
  assert.deepEqual(line, [
    {x: 6, y: 8},
    {x: 21, y: 28},
  ]);
  assert.equal(lineBetween(one, {x: 0, y: 25, radius: 15}), null);
});

test('a speck has no badge, no negative inside, and grows when it is brought out', () => {
  assert.equal(badgeOn(8, 5), null);
  assert.ok(badgeOn(15, 5));
  assert.equal(badgeOn(15, 500), null);
  assert.equal(insideOf(0.3), 0);
  assert.ok(insideOf(40) < 40);
  assert.equal(broughtOut({x: 1, y: 2, radius: 3}).radius, 13);
  assert.equal(broughtOut({x: 1, y: 2, radius: 30}).radius, 30);
});

test('only what more is needed of ripples, the largest first', () => {
  const mapOf = amounts => ({
    links: [],
    bubbles: Object.entries(amounts).map(([id, amount]) => ({
      id,
      item: {id, amount},
      size: amount ?? 1,
    })),
  });
  const before = mapOf({a: 1, b: 2, c: 3, d: null});
  const after = mapOf({a: 2, b: 9, c: 3, d: null, fresh: 4});
  assert.deepEqual(grownBubbles(before, after), ['b', 'a']);
});

test('the pace is the same on a fast screen, and a hiccup is not made up for', () => {
  const ticksOver = (frames, frameMs) => {
    const clock = new TickClock();
    clock.ticksAt(1000);
    let ticks = 0;
    for (let frame = 1; frame <= frames; frame += 1) ticks += clock.ticksAt(1000 + frame * frameMs);
    return ticks;
  };
  assert.ok(Math.abs(ticksOver(60, 1000 / 60) - 60) <= 1);
  assert.ok(Math.abs(ticksOver(120, 1000 / 120) - 60) <= 1);
  const clock = new TickClock();
  clock.ticksAt(1000);
  assert.equal(clock.ticksAt(3000), 1);
});
