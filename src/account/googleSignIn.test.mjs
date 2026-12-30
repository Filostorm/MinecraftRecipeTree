import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {finishGoogleSignIn, prepareGoogleSignIn} from './googleSignIn.ts';
import {completeProviderSignIn, performProviderSignIn} from './providerSignIn.ts';
import {NONCE_HASH_PATTERN, SIGN_IN_STATE_PATTERN} from './signInRoutes.ts';

const ORIGIN = 'https://recipes.example';

function accountClient(error = null) {
  const calls = [];
  return {calls, auth: {signInWithIdToken: async credentials => {calls.push(credentials); return {error};}}};
}

test('a Google sign-in starts on our own site and sends only the hash of its secret', async () => {
  const {pending, url} = await prepareGoogleSignIn('app', ORIGIN);
  const page = new URL(url);
  assert.equal(`${page.origin}${page.pathname}`, `${ORIGIN}/api/auth/sign-in/start`);
  assert.equal(page.searchParams.get('state'), pending.state);
  assert.equal(SIGN_IN_STATE_PATTERN.exec(pending.state)?.[1], 'app');
  const sent = page.searchParams.get('nonce');
  assert.match(sent, NONCE_HASH_PATTERN);
  assert.equal(sent, createHash('sha256').update(pending.nonce).digest('hex'));
  assert.ok(!url.includes(pending.nonce));
  assert.notDeepEqual((await prepareGoogleSignIn('app', ORIGIN)).pending, pending);
});

test("Google's reply is exchanged only when it answers this sign-in", async () => {
  const pending = {state: 'app.mine', nonce: 'secret'};
  const accepted = accountClient();
  await finishGoogleSignIn(accepted, pending, new URLSearchParams({google_state: 'app.mine', google_id_token: 'a.b.c'}));
  assert.deepEqual(accepted.calls, [{provider: 'google', token: 'a.b.c', nonce: 'secret'}]);

  const refused = accountClient();
  await assert.rejects(
    finishGoogleSignIn(refused, pending, new URLSearchParams({google_state: 'app.other', google_id_token: 'a.b.c'})),
    /different sign-in/u,
  );
  await assert.rejects(
    finishGoogleSignIn(refused, pending, new URLSearchParams({google_state: 'app.mine', google_error: 'failed'})),
    /could not complete/u,
  );
  await assert.rejects(
    finishGoogleSignIn(refused, pending, new URLSearchParams({google_state: 'app.mine'})),
    /could not complete/u,
  );
  await finishGoogleSignIn(refused, pending, new URLSearchParams({google_state: 'app.mine', google_error: 'access_denied'}));
  assert.deepEqual(refused.calls, [], 'cancelling is not an error and signs nobody in');

  await assert.rejects(
    finishGoogleSignIn(accountClient(new Error('token expired')), pending, new URLSearchParams({google_state: 'app.mine', google_id_token: 'a.b.c'})),
    /token expired/u,
  );
});

/** Just enough of a browser tab to leave for Google's page and come back. */
function browserTab(context, address) {
  const stored = new Map();
  const visited = [];
  const window = {
    location: {...parts(address), assign: url => visited.push(url)},
    history: {state: null, replaceState: (_state, _title, url) => Object.assign(window.location, parts(new URL(url, ORIGIN)))},
    sessionStorage: {
      getItem: key => stored.get(key) ?? null,
      setItem: (key, value) => stored.set(key, value),
      removeItem: key => stored.delete(key),
    },
  };
  function parts(value) {
    const {origin, pathname, search, hash} = new URL(value);
    return {origin, pathname, search, hash};
  }
  globalThis.window = window;
  context.after(() => {delete globalThis.window;});
  return {window, stored, visited, arrive: url => Object.assign(window.location, parts(url))};
}

test('the website finishes a Google sign-in when the same tab comes back', async context => {
  const tab = browserTab(context, `${ORIGIN}/?dataset=pack`);
  const client = accountClient();
  await performProviderSignIn(client, 'google', `${ORIGIN}/`);
  const state = new URL(tab.visited[0]).searchParams.get('state');
  assert.match(state, /^web\./u);

  tab.arrive(`${ORIGIN}/#${new URLSearchParams({google_state: state, google_id_token: 'a.b.c'})}`);
  await completeProviderSignIn(client);
  assert.equal(client.calls.length, 1);
  assert.equal(client.calls[0].token, 'a.b.c');
  assert.equal(tab.window.location.hash, '', 'the token leaves the address bar');
  assert.equal(tab.stored.size, 0, 'the saved request is used once');
});

test('an ordinary visit signs nobody in, and a reply from another tab is refused', async context => {
  const tab = browserTab(context, `${ORIGIN}/#section`);
  const client = accountClient();
  await completeProviderSignIn(client);
  assert.equal(tab.window.location.hash, '#section');

  tab.arrive(`${ORIGIN}/#google_state=web.x&google_id_token=a.b.c`);
  await assert.rejects(completeProviderSignIn(client), /another tab/u);
  assert.equal(tab.window.location.hash, '');
  assert.deepEqual(client.calls, []);
});
