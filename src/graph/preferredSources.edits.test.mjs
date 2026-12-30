import assert from 'node:assert/strict';
import test from 'node:test';
import {notifyPreferredSourcesEdited, onPreferredSourcesEdited} from './preferredSources.ts';

test('the tree hears of a favorite changed in the list until it stops listening', () => {
  let heard = 0;
  const stop = onPreferredSourcesEdited(() => { heard += 1; });
  notifyPreferredSourcesEdited();
  stop();
  notifyPreferredSourcesEdited();
  assert.equal(heard, 1);
});
