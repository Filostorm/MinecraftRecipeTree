import assert from 'node:assert/strict';
import test from 'node:test';
import {GOOGLE_CLIENT_ID} from '../src/account/supabaseConfig.ts';
import {handleSignIn} from './signIn.ts';
import {TEST_ORIGIN, TEST_SUPABASE_URL} from './testSupabaseAuth.mjs';

const START = `${TEST_ORIGIN}/api/auth/sign-in/start`;
const RETURN = `${TEST_ORIGIN}/api/auth/sign-in/google`;
const STATE = 'a'.repeat(48);
const NONCE_HASH = 'b'.repeat(64);
const CHALLENGE = 'c'.repeat(43);
const TOKEN = 'header.payload.signature';

const send = (url, init) => handleSignIn(new Request(url, init), {SUPABASE_URL: TEST_SUPABASE_URL}, new URL(url));
const open = query => send(`${START}?${new URLSearchParams(query)}`);
const googleReply = fields => send(RETURN, {method: 'POST', body: new URLSearchParams(fields)});

function destination(response) {
  const url = new URL(response.headers.get('location'));
  return {page: `${url.protocol}//${url.host}${url.pathname}`, query: Object.fromEntries(url.searchParams), reply: Object.fromEntries(new URLSearchParams(url.hash.slice(1)))};
}

test('Google sign-in returns to this site, which is the address its page shows', async () => {
  const response = await open({provider: 'google', state: `app.${STATE}`, nonce: NONCE_HASH});
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const {page, query} = destination(response);
  assert.equal(page, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.deepEqual(query, {
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: RETURN,
    response_type: 'id_token',
    response_mode: 'form_post',
    scope: 'openid email profile',
    state: `app.${STATE}`,
    nonce: NONCE_HASH,
  });
});

test('Discord and Apple go on to the account service and can only return to the app', async () => {
  for (const provider of ['discord', 'apple']) {
    const response = await open({provider, code_challenge: CHALLENGE, redirect_to: 'https://evil.example/'});
    assert.equal(response.status, 302);
    const {page, query} = destination(response);
    assert.equal(page, `${TEST_SUPABASE_URL}/auth/v1/authorize`);
    assert.deepEqual(query, {
      provider,
      redirect_to: 'minecraft-recipe-tree://auth/callback',
      code_challenge: CHALLENGE,
      code_challenge_method: 's256',
    });
  }
});

test('a sign-in link with missing or altered parts goes nowhere', async () => {
  for (const query of [
    {},
    {provider: 'github', code_challenge: CHALLENGE},
    {provider: 'google', state: STATE, nonce: NONCE_HASH},
    {provider: 'google', state: `app.${STATE}`, nonce: 'short'},
    {provider: 'google', state: `other.${STATE}`, nonce: NONCE_HASH},
    {provider: 'discord'},
    {provider: 'apple', code_challenge: `${CHALLENGE}&redirect_to=x`},
  ]) {
    const response = await open(query);
    assert.equal(response.status, 400, JSON.stringify(query));
    assert.equal(response.headers.get('location'), null);
  }
});

test("Google's reply goes back to wherever the sign-in was started", async () => {
  for (const [surface, page] of [['app', 'minecraft-recipe-tree://auth/callback'], ['web', `${TEST_ORIGIN}/`]]) {
    const response = await googleReply({state: `${surface}.${STATE}`, id_token: TOKEN});
    assert.equal(response.status, 303);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const sent = destination(response);
    assert.equal(sent.page, page);
    assert.deepEqual(sent.query, {}, 'the token stays out of server logs');
    assert.deepEqual(sent.reply, {google_state: `${surface}.${STATE}`, google_id_token: TOKEN});
  }
});

test('a cancelled or failed Google sign-in is reported without repeating what Google sent', async context => {
  context.mock.method(console, 'error', () => {});
  const state = `web.${STATE}`;
  const reply = async fields => destination(await googleReply({state, ...fields})).reply;
  assert.deepEqual(await reply({error: 'access_denied'}), {google_state: state, google_error: 'access_denied'});
  assert.deepEqual(await reply({error: '<script>'}), {google_state: state, google_error: 'failed'});
  assert.deepEqual(await reply({id_token: 'not a token'}), {google_state: state, google_error: 'failed'});
});

test('replies that no sign-in asked for are refused', async () => {
  assert.equal((await googleReply({id_token: TOKEN})).status, 400);
  assert.equal((await googleReply({state: `https://evil.example/.${STATE}`, id_token: TOKEN})).status, 400);
  assert.equal((await googleReply({state: `app.${STATE}`, id_token: 'x'.repeat(20_000)})).status, 413);
});

test('each sign-in route answers only its own method', async () => {
  assert.equal((await send(START, {method: 'POST'})).status, 405);
  assert.equal((await send(RETURN)).status, 405);
  assert.equal((await send(`${TEST_ORIGIN}/api/auth/sign-in/other`)).status, 404);
});
