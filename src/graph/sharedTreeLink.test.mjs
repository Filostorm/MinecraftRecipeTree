import assert from 'node:assert/strict';
import test from 'node:test';
import {sharedTreeCodeIn, takeSharedTreeCode} from './sharedTreeLink.ts';

test('a pasted tree link is recognized and a tree file is not', () => {
  assert.equal(sharedTreeCodeIn(' https://tree.example/t/bcdfghjkmn '), 'BCDFGHJKMN');
  assert.equal(sharedTreeCodeIn('https://tree.example/?dataset=pack&tree=BCDFGHJKMN#x'), 'BCDFGHJKMN');
  assert.equal(sharedTreeCodeIn('https://tree.example/t/BCDFGHJKMNPQ'), null);
  assert.equal(sharedTreeCodeIn('{"rootKey":"item|a:b/t/BCDFGHJKMN"}'), null);
  assert.equal(sharedTreeCodeIn('BCDFGHJKMN'), null);
});

test('a tree link opens once and leaves the rest of the address alone', context => {
  const location = {href: 'https://tree.example/?dataset=pack&tree=BCDFGHJKMN'};
  globalThis.window = {location, history: {state: null, replaceState: (_state, _title, url) => { location.href = url; }}};
  context.after(() => { delete globalThis.window; });
  assert.equal(takeSharedTreeCode(), 'BCDFGHJKMN');
  assert.equal(location.href, 'https://tree.example/?dataset=pack');
  assert.equal(takeSharedTreeCode(), null);
});
