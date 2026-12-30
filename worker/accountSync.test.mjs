import assert from 'node:assert/strict';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import {sqliteD1} from './testD1.mjs';
import {readFileSync} from 'node:fs';
import {
  TEST_ORIGIN,
  TEST_USER_ID,
  supabaseTestAuthentication,
} from './testSupabaseAuth.mjs';

const {
  ACCOUNT_SYNC_ROUTE_PREFIX,
  MAX_SYNC_PUSH_CHANGES,
  MAX_SYNC_TREES_PER_ACCOUNT,
  describeTreeDocument,
  handleAccountSync,
  normalizeUserCode,
} = await import('./accountSync.ts');
const {AUTH_ROUTE_PREFIX, handleUserAccounts} = await import('./userAccounts.ts');
const authentication = await supabaseTestAuthentication();
test.after(() => authentication.restoreFetch());

const TREE_A = '11111111-1111-4111-8111-111111111111';
const TREE_B = '22222222-2222-4222-8222-222222222222';

function database() {
  const d1 = sqliteD1();
  return {...d1, runtime: {...authentication.runtime, DB: d1.DB}};
}

function tree(rootKey = 'item|minecraft:piston', extra = {}) {
  return {
    format: 'minecraft-recipe-tree',
    version: 1,
    createdAt: '2026-12-05T00:00:00.000Z',
    pack: {minecraftVersion: '1.20.1', name: 'Example Pack', version: '1.0.0'},
    rootKey,
    direction: 'inputs',
    selections: [
      {path: [], itemKey: rootKey, source: {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:piston'}},
    ],
    ...extra,
  };
}

function call(runtime, path, {method = 'GET', body, authorization = authentication.authorization, origin = TEST_ORIGIN, ip = '192.0.2.10'} = {}) {
  const headers = {};
  if (authorization) headers.Authorization = authorization;
  if (origin) headers.Origin = origin;
  if (ip) headers['CF-Connecting-IP'] = ip;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const request = new Request(`${TEST_ORIGIN}${ACCOUNT_SYNC_ROUTE_PREFIX}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return handleAccountSync(request, runtime, new URL(request.url));
}

const push = (runtime, changes, options = {}) =>
  call(runtime, 'trees', {method: 'POST', body: {source: 'web', changes}, ...options});

async function linkedDevice(runtime, deviceName = 'Minecraft 1.20.1 · Example Pack') {
  const started = await (await call(runtime, 'link/start', {
    method: 'POST', body: {deviceName}, authorization: null, origin: null,
  })).json();
  const approved = await call(runtime, 'link/approve', {method: 'POST', body: {userCode: started.userCode}});
  assert.equal(approved.status, 200);
  const polled = await (await call(runtime, 'link/poll', {
    method: 'POST', body: {deviceCode: started.deviceCode}, authorization: null, origin: null,
  })).json();
  assert.equal(polled.status, 'approved');
  return {...started, token: polled.token, authorization: `Bearer ${polled.token}`};
}

test('tree documents keep unknown fields and enforce the server contract', () => {
  const described = describeTreeDocument(tree('item|a', {reusableInputs: [{path: [0], itemKey: 'item|b'}]}));
  assert.equal(described.minecraftVersion, '1.20.1');
  assert.equal(described.packName, 'Example Pack');
  assert.match(described.serialized, /reusableInputs/u);
  for (const invalid of [
    null,
    {...tree(), format: 'other'},
    {...tree(), version: 2},
    {...tree(), direction: 'sideways'},
    {...tree(), pack: {}},
    {...tree(), selections: Array(2049).fill({})},
    {...tree(), selections: ['x']},
    {...tree(), filler: 'x'.repeat(1_048_576)},
  ]) {
    assert.throws(() => describeTreeDocument(invalid));
  }
});

test('link codes normalize spacing, case and hyphens but refuse other alphabets', () => {
  assert.equal(normalizeUserCode('bcdf-ghjk'), 'BCDFGHJK');
  assert.equal(normalizeUserCode(' BCDF GHJK '), 'BCDFGHJK');
  assert.equal(normalizeUserCode('AEIO-UAEI'), null);
  assert.equal(normalizeUserCode('BCDF'), null);
  assert.equal(normalizeUserCode(42), null);
});

test('sync requires an account and refuses cross-origin browser writes', async () => {
  const {runtime, sql} = database();
  assert.equal((await call(runtime, 'trees', {authorization: null})).status, 401);
  assert.equal((await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}], {origin: 'https://other.example'})).status, 403);
  assert.equal((await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}], {origin: null})).status, 403);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_trees').get().n, 0);
  sql.close();
});

test('pushes assign increasing revisions and pulls page by cursor', async () => {
  const {runtime, sql} = database();
  const first = await (await push(runtime, [
    {id: TREE_A, baseRevision: 0, document: tree('item|a')},
    {id: TREE_B, baseRevision: 0, document: tree('item|b')},
  ])).json();
  assert.deepEqual(first.results, [
    {id: TREE_A, status: 'saved', revision: 1},
    {id: TREE_B, status: 'saved', revision: 2},
  ]);
  const edited = await (await push(runtime, [{id: TREE_A, baseRevision: 1, document: tree('item|a2')}])).json();
  assert.deepEqual(edited.results, [{id: TREE_A, status: 'saved', revision: 3}]);

  const all = await (await call(runtime, 'trees?since=0')).json();
  assert.equal(all.cursor, 3);
  assert.equal(all.more, false);
  assert.deepEqual(all.trees.map(entry => [entry.id, entry.revision, entry.document.rootKey, entry.source]), [
    [TREE_B, 2, 'item|b', 'web'],
    [TREE_A, 3, 'item|a2', 'web'],
  ]);
  const later = await (await call(runtime, 'trees?since=2')).json();
  assert.deepEqual(later.trees.map(entry => entry.id), [TREE_A]);
  assert.deepEqual(await (await call(runtime, 'trees?since=3')).json(), {cursor: 3, more: false, trees: []});
  assert.equal((await call(runtime, 'trees?since=-1')).status, 400);
  assert.equal((await call(runtime, 'trees?since=0&x=1')).status, 400);

  const plan = sql.prepare(
    'EXPLAIN QUERY PLAN SELECT revision, byte_length FROM account_trees WHERE user_id = ? AND revision > ? ORDER BY revision LIMIT 26',
  ).all(TEST_USER_ID, 0);
  assert.match(JSON.stringify(plan), /account_trees_user_revision_idx/u);
  assert.doesNotMatch(JSON.stringify(plan), /TEMP B-TREE|SCAN account_trees/u);
  sql.close();
});

test('summaries list changes without documents and single trees are fetched on demand', async () => {
  const {runtime, sql} = database();
  await push(runtime, [
    {id: TREE_A, baseRevision: 0, document: tree('item|a')},
    {id: TREE_B, baseRevision: 0, document: tree('item|b')},
  ]);
  await push(runtime, [{id: TREE_B, baseRevision: 2, document: null}]);
  const summaries = await (await call(runtime, 'trees?since=0&documents=0')).json();
  assert.equal(summaries.cursor, 3);
  assert.equal(summaries.more, false);
  assert.deepEqual(summaries.trees.map(entry => [entry.id, entry.revision, entry.deleted, entry.rootKey, entry.packName, entry.minecraftVersion]), [
    [TREE_A, 1, false, 'item|a', 'Example Pack', '1.20.1'],
    [TREE_B, 3, true, 'item|b', 'Example Pack', '1.20.1'],
  ]);
  assert.ok(summaries.trees.every(entry => !('document' in entry)));
  assert.ok(summaries.trees[0].byteLength > 0);
  assert.equal((await call(runtime, 'trees?since=0&documents=2')).status, 400);

  const single = await (await call(runtime, `trees/${TREE_A}`)).json();
  assert.equal(single.tree.revision, 1);
  assert.equal(single.tree.document.rootKey, 'item|a');
  const deleted = await (await call(runtime, `trees/${TREE_B}`)).json();
  assert.deepEqual([deleted.tree.deleted, deleted.tree.document], [true, null]);
  assert.equal((await call(runtime, 'trees/33333333-3333-4333-8333-333333333333')).status, 404);
  assert.equal((await call(runtime, 'trees/nope')).status, 404);
  assert.equal((await call(runtime, `trees/${TREE_A}`, {authorization: null})).status, 401);
  assert.equal((await call(runtime, `trees/${TREE_A}`, {method: 'DELETE'})).status, 405);
  sql.close();
});

test('a stale base revision is a conflict that returns the stored tree untouched', async () => {
  const {runtime, sql} = database();
  await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree('item|a')}]);
  await push(runtime, [{id: TREE_A, baseRevision: 1, document: tree('item|phone')}]);
  const stale = await (await push(runtime, [{id: TREE_A, baseRevision: 1, document: tree('item|game')}])).json();
  assert.equal(stale.results[0].status, 'conflict');
  assert.equal(stale.results[0].current.revision, 2);
  assert.equal(stale.results[0].current.document.rootKey, 'item|phone');
  assert.equal(JSON.parse(sql.prepare('SELECT document FROM account_trees').get().document).rootKey, 'item|phone');

  // Creating an ID that already exists is also a conflict, never an overwrite.
  const duplicate = await (await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree('item|new')}])).json();
  assert.equal(duplicate.results[0].status, 'conflict');
  // Editing a tree the server never stored reports that nothing is there.
  const missing = await (await push(runtime, [{id: TREE_B, baseRevision: 7, document: tree('item|b')}])).json();
  assert.deepEqual(missing.results, [{id: TREE_B, status: 'conflict', current: null}]);
  sql.close();
});

test('retrying a write whose response was lost is accepted without a new revision', async () => {
  const {runtime, sql} = database();
  const change = {id: TREE_A, baseRevision: 0, document: tree('item|a')};
  await push(runtime, [change]);
  const retried = await (await push(runtime, [change])).json();
  assert.deepEqual(retried.results, [{id: TREE_A, status: 'saved', revision: 1}]);
  sql.close();
});

test('deletions leave a tombstone that other devices pull', async () => {
  const {runtime, sql} = database();
  await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree('item|a')}]);
  assert.equal((await push(runtime, [{id: TREE_B, baseRevision: 0, document: null}])).status, 400);
  const removed = await (await push(runtime, [{id: TREE_A, baseRevision: 1, document: null}])).json();
  assert.deepEqual(removed.results, [{id: TREE_A, status: 'saved', revision: 2}]);
  const pulled = await (await call(runtime, 'trees?since=1')).json();
  assert.deepEqual(pulled.trees.map(entry => [entry.id, entry.deleted, entry.document]), [[TREE_A, true, null]]);
  // An offline edit made before the deletion arrives must not silently resurrect the tree.
  const resurrect = await (await push(runtime, [{id: TREE_A, baseRevision: 1, document: tree('item|a')}])).json();
  assert.equal(resurrect.results[0].status, 'conflict');
  assert.equal(resurrect.results[0].current.deleted, true);
  sql.close();
});

test('push batches are bounded in count, shape and per-account trees', async () => {
  const {runtime, sql} = database();
  const id = index => `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`;
  assert.equal((await push(runtime, [])).status, 400);
  assert.equal((await push(runtime, Array.from({length: MAX_SYNC_PUSH_CHANGES + 1}, (_, index) => ({id: id(index), baseRevision: 0, document: tree()})))).status, 400);
  assert.equal((await push(runtime, [{id: 'not-a-uuid', baseRevision: 0, document: tree()}])).status, 400);
  assert.equal((await push(runtime, [{id: TREE_A, baseRevision: 0, document: {format: 'nope'}}])).status, 400);
  assert.equal((await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}, {id: TREE_A, baseRevision: 0, document: tree()}])).status, 400);
  assert.equal((await call(runtime, 'trees', {method: 'POST', body: {source: 'toaster', changes: [{id: TREE_A, baseRevision: 0, document: tree()}]}})).status, 400);

  await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}]);
  const insert = sql.prepare(`INSERT INTO account_trees
    (user_id, tree_id, revision, deleted, minecraft_version, pack_name, root_key, source, document, byte_length, updated_at)
    VALUES (?, ?, ?, 0, '1.20.1', NULL, 'item|x', 'web', '{}', 2, 1)`);
  for (let index = 1; index < MAX_SYNC_TREES_PER_ACCOUNT; index += 1) insert.run(TEST_USER_ID, id(index), 1000 + index);
  const full = await (await push(runtime, [{id: TREE_B, baseRevision: 0, document: tree()}])).json();
  assert.deepEqual(full.results, [{id: TREE_B, status: 'limit'}]);
  // Existing trees stay editable at the limit.
  const edit = await (await push(runtime, [{id: TREE_A, baseRevision: 1, document: tree('item|edited')}])).json();
  assert.equal(edit.results[0].status, 'saved');
  sql.close();
});

test('a full push batch stays inside the free-tier D1 query budget', async () => {
  const {runtime, sql, queries, reset} = database();
  const id = index => `${String(index).padStart(8, '0')}-0000-4000-8000-000000000000`;
  const changes = Array.from({length: MAX_SYNC_PUSH_CHANGES}, (_, index) => ({id: id(index), baseRevision: 0, document: tree()}));
  await push(runtime, changes);
  reset();
  // Worst case: every change conflicts and needs its stored row read back.
  const conflicted = await (await push(runtime, changes.map(change => ({...change, baseRevision: 9, document: tree('item|other')})))).json();
  assert.ok(conflicted.results.every(result => result.status === 'conflict'));
  assert.ok(queries() <= 40, `used ${queries()} queries`);
  sql.close();
});

test('a link code connects a Minecraft install that then syncs without a browser session', async () => {
  const {runtime, sql} = database();
  await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree('item|web')}]);
  const started = await (await call(runtime, 'link/start', {
    method: 'POST', body: {deviceName: 'Minecraft 1.20.1 · Example Pack'}, authorization: null, origin: null,
  })).json();
  assert.match(started.userCode, /^[BCDFGHJKLMNPQRSTVWXZ2-9]{4}-[BCDFGHJKLMNPQRSTVWXZ2-9]{4}$/u);
  assert.equal(started.verificationUrl, `${TEST_ORIGIN}/link?code=${started.userCode}`);
  assert.equal(started.interval, 5);
  const poll = () => call(runtime, 'link/poll', {method: 'POST', body: {deviceCode: started.deviceCode}, authorization: null, origin: null});
  assert.deepEqual(await (await poll()).json(), {status: 'pending'});

  const described = await (await call(runtime, `link/request?code=${started.userCode.toLowerCase()}`)).json();
  assert.equal(described.deviceName, 'Minecraft 1.20.1 · Example Pack');
  assert.equal(described.account, 'Recipe Builder');
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: started.userCode}, origin: 'https://other.example'})).status, 403);
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: started.userCode}, authorization: null})).status, 401);
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: started.userCode}})).status, 200);
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: started.userCode}})).status, 404);

  const approved = await (await poll()).json();
  assert.equal(approved.status, 'approved');
  assert.equal(approved.displayName, 'Recipe Builder');
  assert.match(approved.token, /^mrtd_[A-Za-z0-9_-]{43}$/u);
  // The code is single-use and the stored credential is only a hash.
  assert.equal((await poll()).status, 410);
  const stored = sql.prepare('SELECT token_hash FROM account_devices').get().token_hash;
  assert.match(stored, /^[a-f0-9]{64}$/u);
  assert.ok(!stored.includes(approved.token.slice(5)));

  const device = {authorization: `Bearer ${approved.token}`, origin: null};
  const pulled = await (await call(runtime, 'trees?since=0', device)).json();
  assert.equal(pulled.trees[0].document.rootKey, 'item|web');
  const saved = await (await call(runtime, 'trees', {method: 'POST', body: {changes: [{id: TREE_B, baseRevision: 0, document: tree('item|game')}]}, ...device})).json();
  assert.deepEqual(saved.results, [{id: TREE_B, status: 'saved', revision: 2}]);
  assert.equal(sql.prepare('SELECT source FROM account_trees WHERE tree_id = ?').get(TREE_B).source, 'minecraft');
  sql.close();
});

test('a device token cannot manage devices and stops working once removed', async () => {
  const {runtime, sql} = database();
  const device = await linkedDevice(runtime);
  assert.equal((await call(runtime, 'devices', {authorization: device.authorization, origin: null})).status, 401);
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: 'BCDF-GHJK'}, authorization: device.authorization})).status, 401);
  const listed = await (await call(runtime, 'devices')).json();
  assert.equal(listed.devices.length, 1);
  assert.equal(listed.devices[0].name, 'Minecraft 1.20.1 · Example Pack');
  assert.equal((await call(runtime, `devices/${listed.devices[0].id}`, {method: 'DELETE', origin: null})).status, 403);
  assert.equal((await call(runtime, `devices/${listed.devices[0].id}`, {method: 'DELETE'})).status, 200);
  assert.equal((await call(runtime, `devices/${listed.devices[0].id}`, {method: 'DELETE'})).status, 404);
  assert.equal((await call(runtime, 'trees?since=0', {authorization: device.authorization, origin: null})).status, 401);
  assert.equal((await call(runtime, 'trees?since=0', {authorization: `Bearer mrtd_${'A'.repeat(43)}`, origin: null})).status, 401);
  sql.close();
});

test('link requests expire, are rate limited per address, and need a client address', async () => {
  const {runtime, sql} = database();
  const start = (ip = '192.0.2.20') => call(runtime, 'link/start', {method: 'POST', body: {deviceName: 'Minecraft'}, authorization: null, origin: null, ip});
  assert.equal((await start(null)).status, 503);
  assert.equal((await call(runtime, 'link/start', {method: 'POST', body: {deviceName: ''}, authorization: null, origin: null})).status, 400);
  const first = await (await start()).json();
  sql.prepare('UPDATE account_device_links SET expires_at = 1').run();
  assert.equal((await call(runtime, 'link/poll', {method: 'POST', body: {deviceCode: first.deviceCode}, authorization: null, origin: null})).status, 410);
  assert.equal((await call(runtime, 'link/approve', {method: 'POST', body: {userCode: first.userCode}})).status, 404);
  assert.equal((await call(runtime, `link/request?code=${first.userCode}`)).status, 404);
  for (let index = 0; index < 5; index += 1) assert.equal((await start()).status, 200);
  const limited = await start();
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('retry-after')) > 0);
  assert.equal((await start('192.0.2.21')).status, 200);
  sql.close();
});

test('deleting the account removes its trees, devices and pending links', async () => {
  const {runtime, sql} = database();
  await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}]);
  await call(runtime, 'records', {method: 'POST', body: {source: 'web', changes: [{kind: 'setting', key: 'theme', value: 'dark'}]}});
  await linkedDevice(runtime);
  const pending = await (await call(runtime, 'link/start', {method: 'POST', body: {deviceName: 'Second'}, authorization: null, origin: null})).json();
  await call(runtime, 'link/approve', {method: 'POST', body: {userCode: pending.userCode}});
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) =>
    String(input instanceof Request ? input.url : input).includes('/auth/v1/admin/users/')
      ? new Response(null, {status: 204})
      : previousFetch(input, init);
  try {
    const request = new Request(`${TEST_ORIGIN}${AUTH_ROUTE_PREFIX}account`, {
      method: 'DELETE',
      headers: {Authorization: authentication.authorization, Origin: TEST_ORIGIN},
    });
    const response = await handleUserAccounts(
      request,
      {...runtime, SUPABASE_SECRET_KEY: `sb_secret_${'a'.repeat(40)}`},
      new URL(request.url),
    );
    assert.equal(response.status, 200);
  } finally {
    globalThis.fetch = previousFetch;
  }
  for (const table of ['account_trees', 'account_records', 'account_devices', 'account_device_links', 'account_sync_state', 'users']) {
    assert.equal(sql.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n, 0, table);
  }
  sql.close();
});

test('the checked-in migration creates the same tables the Worker creates lazily', () => {
  const sql = new DatabaseSync(':memory:');
  sql.exec('CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL)');
  for (const file of ['0012_account_sync.sql', '0013_sync_worlds.sql', '0014_shared_trees.sql']) {
    const migration = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8');
    for (const statement of migration.split('--> statement-breakpoint')) sql.exec(statement);
  }
  const columns = table => sql.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name).sort();
  const {sql: lazy, DB} = database();
  return (async () => {
    const {ensureAccountSyncSchema} = await import('./accountSyncSchema.ts');
    lazy.exec('CREATE TABLE users (id TEXT PRIMARY KEY NOT NULL)');
    await ensureAccountSyncSchema(DB);
    for (const table of ['account_sync_state', 'account_trees', 'account_records', 'account_devices', 'account_device_links', 'sync_worlds', 'account_worlds', 'sync_code_attempts', 'account_tree_worlds', 'shared_trees']) {
      assert.deepEqual(columns(table), lazy.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name).sort(), table);
    }
    const indexes = db => db.prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND (name LIKE 'account_%' OR name LIKE 'sync_%' OR name LIKE 'shared_%') ORDER BY name").all().map(row => row.name);
    assert.deepEqual(indexes(sql), indexes(lazy));
    sql.close();
    lazy.close();
  })();
});

test('the short link address hands only a well-formed code to the app', async () => {
  const {accountLinkRedirect} = await import('./accountSync.ts');
  const ok = accountLinkRedirect(new URL(`${TEST_ORIGIN}/link?code=abcd-2345`));
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get('location'), `${TEST_ORIGIN}/?link=ABCD-2345`);
  const bad = accountLinkRedirect(new URL(`${TEST_ORIGIN}/link?code=%3Cscript%3E&next=https://evil.example`));
  assert.equal(bad.headers.get('location'), `${TEST_ORIGIN}/`);
});

const PACK = {minecraftVersion: '1.20.1', name: 'Example Pack'};
const pushRecordChanges = (runtime, changes, options = {}) =>
  call(runtime, 'records', {method: 'POST', body: {source: 'web', changes}, ...options});
const pullRecordChanges = async (runtime, since = 0, options = {}) => {
  const response = await call(runtime, `records?since=${since}`, options);
  assert.equal(response.status, 200);
  return response.json();
};

test('recipe choices and settings sync per key and the last write wins', async () => {
  const {runtime} = database();
  const saved = await pushRecordChanges(runtime, [
    {kind: 'choice', pack: PACK, itemKey: 'item|minecraft:piston',
      value: {recipeKey: 'minecraft:crafting|minecraft:piston', kind: 'recipe'}},
    {kind: 'choice', pack: PACK, itemKey: 'item|minecraft:bone', value: {kind: 'mob', mobId: 'minecraft:skeleton'}},
    {kind: 'setting', key: 'graphCompactMode', value: '1'},
  ]);
  assert.equal(saved.status, 200);
  const {results} = await saved.json();
  assert.deepEqual(results.map(result => result.status), ['saved', 'saved', 'saved']);
  assert.deepEqual(results.map(result => result.revision), [1, 2, 3], 'revisions follow request order');

  const pulled = await pullRecordChanges(runtime);
  assert.equal(pulled.cursor, 3);
  assert.equal(pulled.more, false);
  const piston = pulled.records.find(record => record.itemKey === 'item|minecraft:piston');
  assert.deepEqual(piston.pack, {minecraftVersion: PACK.minecraftVersion, name: 'examplepack'});
  assert.deepEqual(piston.value, {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:piston'});
  assert.equal(piston.source, 'web');
  assert.deepEqual(
    pulled.records.find(record => record.kind === 'setting'),
    {kind: 'setting', key: 'graphCompactMode', value: '1', revision: 3, deleted: false, source: 'web',
      updatedAt: pulled.records[2].updatedAt},
  );

  const changed = await (await pushRecordChanges(runtime, [
    {kind: 'setting', key: 'graphCompactMode', value: '0'},
    {kind: 'choice', pack: PACK, itemKey: 'item|minecraft:bone', value: null},
  ])).json();
  assert.deepEqual(changed.results.map(result => result.revision), [4, 5]);
  const later = await pullRecordChanges(runtime, 3);
  assert.deepEqual(later.records.map(record => [record.kind, record.deleted, record.value]), [
    ['setting', false, '0'],
    ['choice', true, null],
  ]);
  assert.equal((await pullRecordChanges(runtime, 5)).records.length, 0);

  // Minecraft and the website may spell the pack differently; the item still has one choice.
  const respelled = {...PACK, name: PACK.name.toUpperCase().replace(' ', ' - ')};
  await pushRecordChanges(runtime, [{kind: 'choice', pack: respelled, itemKey: 'item|minecraft:piston', value: null}]);
  const pistons = (await pullRecordChanges(runtime)).records.filter(record => record.itemKey === 'item|minecraft:piston');
  assert.deepEqual(pistons.map(record => [record.revision, record.deleted]), [[6, true]]);

  // Trees and records share one revision counter, so neither can reuse the other's numbers.
  const savedTree = await (await push(runtime, [{id: TREE_A, baseRevision: 0, document: tree()}])).json();
  assert.equal(savedTree.results[0].revision, 7);
});

test('records refuse malformed choices, foreign origins and oversize batches', async () => {
  const {runtime} = database();
  for (const value of [
    {kind: 'recipe'},
    {kind: 'recipe', recipeKey: 'a|b', ref: [1, 2]},
    {kind: 'recipe', recipeKey: 'a|b', allowFluidTransfer: false},
    {kind: 'mob'},
    {kind: 'teleport', target: 'x'},
  ]) {
    const refused = await pushRecordChanges(runtime, [{kind: 'choice', pack: PACK, itemKey: 'item|a', value}]);
    assert.equal(refused.status, 400, JSON.stringify(value));
  }
  for (const change of [
    {kind: 'choice', pack: {minecraftVersion: '1.20.1'}, itemKey: 'item|a', value: null},
    {kind: 'choice', pack: PACK, itemKey: 'item|a\u001fb', value: null},
    {kind: 'setting', key: '../theme', value: 'dark'},
    {kind: 'setting', key: 'theme', value: 'x'.repeat(16_385)},
    {kind: 'favorite', key: 'a', value: 'b'},
  ]) {
    assert.equal((await pushRecordChanges(runtime, [change])).status, 400, JSON.stringify(change));
  }
  const many = Array.from({length: 41}, (_, index) => ({kind: 'setting', key: `s${index}`, value: '1'}));
  assert.equal((await pushRecordChanges(runtime, many)).status, 400);
  const foreign = await pushRecordChanges(runtime, [{kind: 'setting', key: 'theme', value: 'dark'}], {
    origin: 'https://evil.example',
  });
  assert.equal(foreign.status, 403);
  assert.equal((await call(runtime, 'records?since=0', {authorization: null})).status, 401);
  assert.equal((await call(runtime, 'records?since=x')).status, 400);
});

test('a linked install reads and writes recipe choices but never settings', async () => {
  const {runtime} = database();
  await pushRecordChanges(runtime, [
    {kind: 'setting', key: 'minecraft-recipe-tree-theme', value: 'light'},
    {kind: 'choice', pack: PACK, itemKey: 'item|minecraft:piston',
      value: {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:piston'}},
  ]);
  const device = await linkedDevice(runtime);
  const seen = await pullRecordChanges(runtime, 0, {authorization: device.authorization, origin: null});
  assert.deepEqual(seen.records.map(record => record.kind), ['choice']);
  const refused = await call(runtime, 'records', {
    method: 'POST', authorization: device.authorization, origin: null,
    body: {changes: [{kind: 'setting', key: 'theme', value: 'dark'}]},
  });
  assert.equal(refused.status, 403);
  const saved = await call(runtime, 'records', {
    method: 'POST', authorization: device.authorization, origin: null,
    body: {changes: [{kind: 'choice', pack: PACK, itemKey: 'item|minecraft:piston',
      value: {kind: 'recipe', recipeKey: 'minecraft:crafting|minecraft:piston_alt'}}]},
  });
  assert.equal(saved.status, 200);
  const after = await pullRecordChanges(runtime, seen.cursor);
  assert.equal(after.records[0].source, 'minecraft');
  assert.equal(after.records[0].value.recipeKey, 'minecraft:crafting|minecraft:piston_alt');
});

test('the record limit counts live records only', async () => {
  const records = await import('./accountRecords.ts');
  const {runtime, sql} = database();
  await pushRecordChanges(runtime, [{kind: 'setting', key: 'warmup', value: '1'}]);
  const userId = TEST_USER_ID;
  const insert = sql.prepare(
    `INSERT INTO account_records (user_id, kind, record_key, revision, deleted, value, source, updated_at)
     VALUES (?, 'setting', ?, 1, 0, '1', 'web', 0)`,
  );
  sql.exec('BEGIN');
  for (let index = 1; index < records.MAX_SYNC_RECORDS_PER_ACCOUNT; index += 1) insert.run(userId, `filler${index}`);
  sql.exec('COMMIT');
  const full = await (await pushRecordChanges(runtime, [
    {kind: 'setting', key: 'warmup', value: '2'},
    {kind: 'setting', key: 'brandNew', value: '1'},
  ])).json();
  assert.deepEqual(full.results.map(result => result.status), ['saved', 'limit']);
  const freed = await (await pushRecordChanges(runtime, [
    {kind: 'setting', key: 'filler1', value: null},
    {kind: 'setting', key: 'brandNew', value: '1'},
  ])).json();
  assert.deepEqual(freed.results.map(result => result.status), ['saved', 'saved']);
});
