import assert from 'node:assert/strict';
import test from 'node:test';
import {
  OVERVIEW_MARGIN,
  isOnHeader,
  nodeBox,
  overviewNodeAt,
  stillCovers,
} from './treeOverview.ts';

const item = extra => ({id: 'root.s.0', key: 'item|a:b', ancestors: ['root'], ...extra});
const laid = extra => ({id: 'n', kind: 'item', x: 0, y: 0, w: 172, h: 58, item: item(), ...extra});

test('a node has the box it has close up', () => {
  assert.deepEqual(nodeBox(laid(), {}), {
    fill: 'panel',
    border: 'border',
    borderWidth: 1,
    radius: 9,
  });
  assert.equal(nodeBox(laid({kind: 'source'}), {}).fill, 'panelAlt');
  assert.equal(nodeBox(laid({w: 52, h: 52, radial: true}), {}).radius, 26);
  assert.equal(nodeBox(laid(), {terminal: true}).border, 'textDim');
  const tool = nodeBox(laid({item: item({nonConsumed: true})}), {});
  assert.deepEqual([tool.fill, tool.border, tool.dash], ['transferPanel', 'transfer', 'dashed']);
});

test('later states of a node win over earlier ones', () => {
  const covered = {byproductCoverage: {remainingAmount: 0}};
  assert.equal(nodeBox(laid(), {terminal: true, ...covered}).border, 'accentAlt');
  assert.equal(nodeBox(laid(), {...covered, collapsedBranch: true}).border, 'accent');
  assert.equal(nodeBox(laid(), {collapsedBranch: true, deferredDuplicate: true}).dash, 'dotted');
});

test('a tap finds the node under it, or the closest one within reach of a finger', () => {
  const nodes = [laid({id: 'left'}), laid({id: 'right', x: 200})];
  assert.equal(overviewNodeAt(nodes, 10, 10, 0.2).id, 'left');
  assert.equal(overviewNodeAt(nodes, 190, 10, 0.2).id, 'right');
  assert.equal(overviewNodeAt(nodes, 190, 10, 1), null);
});

test('the top of a recipe can be tapped however small it is', () => {
  const recipe = laid({kind: 'source', y: 100, h: 260});
  assert.equal(isOnHeader(recipe, 130, 0.4), true);
  assert.equal(isOnHeader(recipe, 200, 0.4), false);
  assert.equal(isOnHeader(recipe, 190, 0.12), true);
});

test('a drawing is moved for as long as it fills the screen', () => {
  const viewport = {w: 1000, h: 600};
  const drawn = {x: 0, y: 0, scale: 0.2};
  assert.equal(stillCovers(drawn, {x: OVERVIEW_MARGIN, y: 0, scale: 0.2}, viewport), true);
  assert.equal(stillCovers(drawn, {x: OVERVIEW_MARGIN + 1, y: 0, scale: 0.2}, viewport), false);
  assert.equal(stillCovers(drawn, {x: 0, y: -OVERVIEW_MARGIN - 1, scale: 0.2}, viewport), false);
  // Zoomed out around the middle, the margin is what comes into view.
  assert.equal(stillCovers(drawn, {x: 100, y: 60, scale: 0.16}, viewport), true);
  assert.equal(stillCovers(drawn, {x: 300, y: 180, scale: 0.11}, viewport), false);
  // A phone draws the next part before the margin it drew is used up.
  assert.equal(stillCovers(drawn, {x: 120, y: 0, scale: 0.2}, viewport, 120), true);
  assert.equal(stillCovers(drawn, {x: 121, y: 0, scale: 0.2}, viewport, 120), false);
});
