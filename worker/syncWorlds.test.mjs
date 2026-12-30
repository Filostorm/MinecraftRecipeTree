import assert from 'node:assert/strict';
import test from 'node:test';
import {sqliteD1} from './testD1.mjs';
import {TEST_ORIGIN, TEST_USER_ID, supabaseTestAuthentication} from './testSupabaseAuth.mjs';

const {handleAccountSync} = await import('./accountSync.ts');
const {MAX_WORLD_BYTES} = await import('./syncWorlds.ts');
const {handleUserAccounts} = await import('./userAccounts.ts');
const authentication = await supabaseTestAuthentication();
test.after(() => authentication.restoreFetch());

const TREE = '11111111-1111-4111-8111-111111111111';
const OTHER_TREE = '22222222-2222-4222-8222-222222222222';
const PACK = {minecraftVersion: '1.20.1', packName: 'Example Pack'};
const MINECRAFT = 'Minecraft 1.20.1 · Example Pack';

function tree(rootKey = 'item|minecraft:piston', name = 'Example Pack') {
  return {
    format: 'minecraft-recipe-tree', version: 1, createdAt: '2026-12-05T00:00:00.000Z',
    pack: {minecraftVersion: '1.20.1', name}, rootKey, direction: 'inputs', selections: [],
  };
}

function site() {
  const d1 = sqliteD1();
  const runtime = {...authentication.runtime, DB: d1.DB};
  const call = async (path, {method = 'GET', body, token, session = false, origin, ip = '192.0.2.10'} = {}) => {
    const headers = {'CF-Connecting-IP': ip};
    if (session) headers.Authorization = authentication.authorization;
    if (token) headers.Authorization = `Bearer ${token}`;
    if (origin !== null && (origin || session)) headers.Origin = origin ?? TEST_ORIGIN;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const request = new Request(`${TEST_ORIGIN}/api/sync/${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await handleAccountSync(request, runtime, new URL(request.url));
    return {status: response.status, body: await response.json(), headers: response.headers};
  };
  const create = (worldName = null) =>
    call('worlds', {method: 'POST', body: {deviceName: MINECRAFT, ...PACK, worldName}});
  const join = (code, options = {}) =>
    call('worlds/join', {method: 'POST', body: {code, deviceName: 'Website', client: 'viewer'}, ...options});
  const push = (token, id, document, baseRevision = 0, options = {}) =>
    call('trees', {method: 'POST', token, body: {source: 'web', changes: [{id, baseRevision, document}]}, ...options});
  return {...d1, runtime, call, create, join, push};
}

test('a code is for the whole pack when the game names no world', async () => {
  const {call} = site();
  const made = await call('worlds', {method: 'POST', body: {deviceName: MINECRAFT, ...PACK}});
  assert.equal(made.status, 200);
  assert.equal(made.body.world.worldName, null);
  const wrong = await call('worlds', {method: 'POST', body: {deviceName: MINECRAFT, ...PACK, worldName: 7}});
  assert.equal(wrong.status, 400);
});

test('a code from Minecraft syncs a browser and a phone without any account', async () => {
  const {create, join, push, call} = site();
  const made = await create();
  assert.equal(made.status, 200);
  assert.match(made.body.world.code, /^[B-DF-HJ-NP-TV-Z2-9]{5}-[B-DF-HJ-NP-TV-Z2-9]{5}$/);
  assert.match(made.body.token, /^mrtd_/);
  assert.equal(made.body.world.worldName, null);

  const browser = await join(made.body.world.code.toLowerCase().replace('-', ' '));
  const phone = await join(made.body.world.code);
  assert.equal(browser.status, 200);
  assert.match(browser.body.token, /^mrtv_/);
  assert.notEqual(browser.body.token, phone.body.token);
  assert.deepEqual(browser.body.world, made.body.world);

  assert.equal((await push(made.body.token, TREE, tree())).body.results[0].status, 'saved');
  const seen = await call('trees', {token: browser.body.token});
  assert.equal(seen.body.trees[0].source, 'minecraft');
  await push(browser.body.token, TREE, tree('item|minecraft:lever'), 1);
  const back = await call('trees?since=1', {token: made.body.token});
  assert.equal(back.body.trees[0].document.rootKey, 'item|minecraft:lever');
  assert.equal(back.body.trees[0].source, 'web');
});

test('two codes never share trees, and a wrong code is refused and limited', async () => {
  const {create, join, push, call} = site();
  const every = (await create()).body;
  const single = (await create('My World')).body;
  assert.equal(single.world.worldName, 'My World');
  await push(every.token, TREE, tree());
  assert.deepEqual((await call('trees', {token: single.token})).body.trees, []);
  assert.equal((await call(`trees/${TREE}`, {token: single.token})).status, 404);

  for (let attempt = 0; attempt < 10; attempt += 1) assert.equal((await join('BBBBB-BBBBB')).status, 404);
  const limited = await join(every.world.code);
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.get('retry-after'));
  assert.equal((await join(every.world.code, {ip: '192.0.2.99'})).status, 200);
});

test('right codes are never counted and new codes are limited per address', async () => {
  const {create, join} = site();
  const {world} = (await create()).body;
  for (let attempt = 0; attempt < 15; attempt += 1) assert.equal((await join(world.code)).status, 200);
  for (let attempt = 0; attempt < 19; attempt += 1) assert.equal((await create()).status, 200);
  assert.equal((await create()).status, 429);
});

test('a game joins only with a code for its own pack', async () => {
  const {create, join} = site();
  const {world} = (await create()).body;
  const game = extra => ({body: {code: world.code, deviceName: MINECRAFT, client: 'minecraft', ...PACK, ...extra}});
  const same = await join('', game({packName: 'EXAMPLE pack'}));
  assert.match(same.body.token, /^mrtd_/);
  assert.equal((await join('', game({packName: 'Another'}))).status, 409);
  assert.equal((await join('', game({minecraftVersion: '1.21.1'}))).status, 409);
});

test('the one-time code of a released mod works without an account', async () => {
  const {join, call, push} = site();
  const started = (await call('link/start', {method: 'POST', body: {deviceName: MINECRAFT}})).body;
  assert.equal((await call('link/poll', {method: 'POST', body: {deviceCode: started.deviceCode}})).body.status, 'pending');
  const browser = await join(started.userCode);
  assert.equal(browser.status, 200);
  assert.equal(browser.body.world.packName, 'Example Pack');
  const game = (await call('link/poll', {method: 'POST', body: {deviceCode: started.deviceCode}})).body;
  assert.equal(game.status, 'approved');
  assert.equal(game.displayName, 'Example Pack');
  await push(game.token, TREE, tree());
  assert.equal((await call('trees', {token: browser.body.token})).body.trees.length, 1);
  // The world has a lasting code of its own for the next device.
  assert.equal((await join(browser.body.world.code)).status, 200);
  assert.equal((await join(started.userCode)).status, 404);
});

test('an account carries its codes to every device and brings the pack along', async () => {
  const {create, join, push, call, sql} = site();
  const choice = {kind: 'choice', pack: {minecraftVersion: '1.20.1', name: 'example pack'}, itemKey: 'item|a', value: {kind: 'recipe', recipeKey: 'r|a'}};
  await push(undefined, TREE, tree(), 0, {session: true});
  await push(undefined, OTHER_TREE, tree('item|b', 'Another Pack'), 0, {session: true});
  await call('records', {method: 'POST', session: true, body: {source: 'web', changes: [choice, {kind: 'setting', key: 'theme', value: 'dark'}]}});
  const every = (await create()).body;
  const single = (await create('My World')).body;
  assert.equal((await join(every.world.code, {session: true})).status, 200);
  assert.equal((await join(single.world.code, {session: true})).status, 200);

  const inGame = (await call('trees', {token: every.token})).body.trees;
  assert.deepEqual(inGame.map(entry => entry.id), [TREE]);
  const records = (await call('records', {token: every.token})).body.records;
  assert.deepEqual(records.map(entry => entry.itemKey), ['item|a']);
  assert.ok(records[0].revision > inGame[0].revision);
  assert.deepEqual((await call('trees', {token: single.token})).body.trees, []);

  const listed = (await call('worlds', {session: true})).body.worlds;
  assert.deepEqual(new Set(listed.map(world => world.code)), new Set([every.world.code, single.world.code]));
  assert.equal((await call('worlds')).status, 401);
  assert.equal((await call('worlds', {token: every.token})).status, 401);

  // Joining again adds nothing twice.
  await join(every.world.code, {session: true});
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_worlds').get().n, 2);
  assert.equal((await call(`worlds/${single.world.id}`, {method: 'DELETE', session: true})).status, 200);
  assert.equal((await call('worlds', {session: true})).body.worlds.length, 1);
});

test('codes joined before signing in are added to the account', async () => {
  const {create, join, call} = site();
  const {world} = (await create()).body;
  await join(world.code);
  const remember = options => call('worlds/remember', {method: 'POST', body: {codes: [world.code, 'nonsense']}, ...options});
  assert.equal((await remember({})).status, 401);
  assert.equal((await remember({session: true, origin: 'https://evil.example'})).status, 403);
  assert.deepEqual((await remember({session: true})).body.worlds, [world]);
});

test('a code still works after its last device leaves, and is cleared once it stays abandoned', async () => {
  const {create, join, push, call, sql} = site();
  const game = (await create()).body;
  const browser = (await join(game.world.code)).body;
  await push(game.token, TREE, tree());
  assert.equal((await call('worlds/current', {method: 'DELETE', token: game.token})).status, 200);
  assert.equal((await call('trees', {token: game.token})).status, 401);
  assert.equal((await call('trees', {token: browser.token})).body.trees.length, 1);
  await call('worlds/current', {method: 'DELETE', token: browser.token});
  const phone = (await join(game.world.code)).body;
  assert.equal((await call('trees', {token: phone.token})).body.trees.length, 1);

  const age = () => sql.prepare("UPDATE users SET created_at = 1, updated_at = 1 WHERE provider = 'world'").run();
  const worlds = () => sql.prepare('SELECT id FROM sync_worlds').all().map(row => row.id);
  age();
  sql.prepare('UPDATE account_devices SET last_used_at = 1').run();
  await create();
  assert.ok(worlds().includes(game.world.id), 'a world with a device and a tree is kept however long it rests');

  await call('worlds/current', {method: 'DELETE', token: phone.token});
  await create();
  assert.ok(worlds().includes(game.world.id), 'leaving starts the wait');
  age();
  sql.prepare('DELETE FROM account_devices').run();
  await create();
  assert.equal(worlds().includes(game.world.id), false);
  sql.prepare("DELETE FROM users WHERE provider = 'world'").run();
  for (const table of ['sync_worlds', 'account_trees', 'account_devices', 'account_sync_state']) {
    assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
});

test('a world without an account can store only so much', async () => {
  const {create, push, sql} = site();
  const game = (await create()).body;
  await push(game.token, TREE, tree());
  sql.prepare('UPDATE account_trees SET byte_length = ?').run(MAX_WORLD_BYTES - 100);
  assert.equal((await push(game.token, OTHER_TREE, tree())).body.results[0].status, 'limit');
  assert.equal((await push(undefined, OTHER_TREE, tree(), 0, {session: true})).body.results[0].status, 'saved');
});

test('viewer tokens sync recipe choices but never settings', async () => {
  const {create, join, call} = site();
  const {world} = (await create()).body;
  const {token} = (await join(world.code)).body;
  const send = changes => call('records', {method: 'POST', token, body: {source: 'ios', changes}});
  assert.equal((await send([{kind: 'setting', key: 'theme', value: 'dark'}])).status, 403);
  const saved = await send([{kind: 'choice', pack: {minecraftVersion: '1.20.1', name: 'Example Pack'}, itemKey: 'item|a', value: null}]);
  assert.equal(saved.body.results[0].status, 'saved');
  assert.equal((await call('records', {token})).body.records[0].source, 'ios');
});

test('deleting an account forgets its codes but leaves the world to its other devices', async () => {
  const {create, join, push, call, runtime, sql} = site();
  const game = (await create()).body;
  await join(game.world.code, {session: true});
  await push(game.token, TREE, tree());
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input).includes('/auth/v1/admin/users/')
      ? new Response(null, {status: 204})
      : previousFetch(input, init);
  try {
    const request = new Request(`${TEST_ORIGIN}/api/auth/account`, {
      method: 'DELETE', headers: {Authorization: authentication.authorization, Origin: TEST_ORIGIN},
    });
    const response = await handleUserAccounts(
      request, {...runtime, SUPABASE_SECRET_KEY: `sb_secret_${'a'.repeat(40)}`}, new URL(request.url),
    );
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = previousFetch;
  }
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM users WHERE id = ?').get(TEST_USER_ID).n, 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_worlds').get().n, 0);
  assert.equal((await call('trees', {token: game.token})).body.trees.length, 1);
});

test('a tree keeps the name of the world it was made in', async () => {
  const {create, join, call} = site();
  const {token, world} = (await create()).body;
  const push = (id, baseRevision, worldName, document = tree()) =>
    call('trees', {method: 'POST', token, body: {changes: [{id, baseRevision, document, worldName}]}});
  await push(TREE, 0, 'My World');
  // Opened and changed in another world, and then on the website, it is still that world's tree.
  await push(TREE, 1, 'Second World', tree('item|minecraft:lever'));
  const browser = (await join(world.code)).body.token;
  await call('trees', {method: 'POST', token: browser, body: {source: 'web', changes: [{id: TREE, baseRevision: 2, document: tree()}]}});
  assert.equal((await push(OTHER_TREE, 0, 'Bad\u202ename')).body.results[0].status, 'saved');
  const names = body => body.trees.map(entry => entry.worldName);
  assert.deepEqual(names((await call('trees', {token: browser})).body), [null, 'My World'].reverse());
  assert.deepEqual(names((await call('trees?documents=0', {token: browser})).body), ['My World', null]);
  assert.equal((await call(`trees/${TREE}`, {token: browser})).body.tree.worldName, 'My World');
  // A refused write names nothing.
  assert.equal((await push(OTHER_TREE, 9, 'Late World', tree('item|c'))).body.results[0].status, 'conflict');
  assert.equal((await call(`trees/${OTHER_TREE}`, {token: browser})).body.tree.worldName, null);
});

test('world names travel with the trees an account brings to a code', async () => {
  const {create, join, call} = site();
  await call('trees', {method: 'POST', session: true, body: {source: 'web', changes: [{id: TREE, baseRevision: 0, document: tree(), worldName: 'My World'}]}});
  const {token, world} = (await create()).body;
  await join(world.code, {session: true});
  assert.equal((await call('trees', {token})).body.trees[0].worldName, 'My World');
});
