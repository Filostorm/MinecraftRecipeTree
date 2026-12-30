import assert from 'node:assert/strict';
import test from 'node:test';
import {onSettingChanged} from '../sync/settingsEvents.ts';
import {graphToggleKey, loadGraphToggle, saveGraphToggle} from './graphPreferences.ts';

function withStorage(entries, run) {
  const store = new Map(Object.entries(entries));
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    writable: true,
    value: {
      getItem: key => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, value),
    },
  });
  try {
    return run(store);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
}

test('someone new gets unique recipes and byproducts, in the plain layout', () => {
  withStorage({}, () => {
    assert.equal(loadGraphToggle('unique'), true);
    assert.equal(loadGraphToggle('byproducts'), true);
    assert.equal(loadGraphToggle('compact'), false);
    assert.equal(loadGraphToggle('radial'), false);
    // Flat chips are something a desktop asks for, never something it is given.
    assert.equal(loadGraphToggle('fastZoom'), false);
  });
});

test('an option comes back the way it was left', () => {
  withStorage({}, () => {
    for (const toggle of ['compact', 'radial', 'unique', 'byproducts', 'fastZoom']) {
      for (const enabled of [true, false]) {
        saveGraphToggle(toggle, enabled);
        assert.equal(loadGraphToggle(toggle), enabled, `${toggle} ${enabled}`);
      }
    }
  });
});

test('options about how trees read follow the account; one about this screen does not', () => {
  const reported = [];
  const stop = onSettingChanged(keys => reported.push(...keys));
  try {
    withStorage({}, () => {
      saveGraphToggle('compact', true);
      saveGraphToggle('fastZoom', true);
    });
  } finally {
    stop();
  }
  assert.deepEqual(reported, [graphToggleKey('compact')]);
});

test('a choice made for the old Packed layout carries over to Radial once', () => {
  withStorage({graphPackedLayout: '1'}, store => {
    assert.equal(loadGraphToggle('radial'), true);
    assert.equal(store.get(graphToggleKey('radial')), '1');
    saveGraphToggle('radial', false);
    assert.equal(loadGraphToggle('radial'), false);
  });
});

test('storage that refuses to answer leaves every option at its start', t => {
  t.mock.method(console, 'error', () => {});
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem() {
        throw new Error('blocked');
      },
      setItem() {
        throw new Error('blocked');
      },
    },
  });
  try {
    assert.equal(loadGraphToggle('unique'), true);
    assert.equal(loadGraphToggle('radial'), false);
    assert.doesNotThrow(() => saveGraphToggle('unique', false));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});
