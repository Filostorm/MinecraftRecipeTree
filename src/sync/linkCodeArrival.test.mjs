import assert from 'node:assert/strict';
import test from 'node:test';
import {forgetLinkCode, takeLinkCode} from './linkCodeArrival.ts';

function openTab(context) {
  const stored = new Map();
  const location = {href: ''};
  globalThis.window = {
    location,
    history: {state: null, replaceState: (_state, _title, url) => { location.href = url; }},
    sessionStorage: {
      getItem: key => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key),
    },
  };
  context.after(() => { delete globalThis.window; });
  return url => { location.href = url; };
}

test('a link code outlives a sign-in on another site, and is used once', context => {
  const visit = openTab(context);
  visit('https://example.test/?dataset=pack&link=abcd-1234');
  assert.equal(takeLinkCode(), 'ABCD-1234');
  assert.equal(window.location.href, 'https://example.test/?dataset=pack');
  visit('https://example.test/');
  assert.equal(takeLinkCode(), 'ABCD-1234');
  forgetLinkCode();
  assert.equal(takeLinkCode(), null);
});

test('something that is not a link code is dropped from the address and not kept', context => {
  const visit = openTab(context);
  visit('https://example.test/?link=%3Cscript%3E');
  assert.equal(takeLinkCode(), null);
  assert.equal(window.location.href, 'https://example.test/');
});
