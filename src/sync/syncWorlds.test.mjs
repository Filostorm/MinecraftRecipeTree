import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {sqliteD1} from '../../worker/testD1.mjs';
import {TEST_ORIGIN, TEST_USER_ID, supabaseTestAuthentication} from '../../worker/testSupabaseAuth.mjs';
import {SyncWorldStore, codeIsComplete, tidyCode} from './syncWorlds.ts';
import {TreeSyncEngine} from './treeSyncEngine.ts';
import {TreeSyncHub} from './treeSyncHub.ts';

const {handleAccountSync} = await import('../../worker/accountSync.ts');
const authentication = await supabaseTestAuthentication();
test.after(() => authentication.restoreFetch());

const PACK = {minecraftVersion: '1.20.1', displayName: 'Example Pack', slug: 'example'};
const settle = () => new Promise(resolve => setTimeout(resolve, 20));

function tree(rootKey) {
  return {
    format: 'minecraft-recipe-tree', version: 1, createdAt: '2026-12-05T00:00:00.000Z',
    pack: {minecraftVersion: '1.20.1', name: 'Example Pack'}, rootKey, direction: 'inputs',
    selections: [{path: [], itemKey: rootKey, source: {kind: 'recipe', recipeKey: `r|${rootKey}`}}],
  };
}

function site() {
  const d1 = sqliteD1();
  const runtime = {...authentication.runtime, DB: d1.DB};
  const send = async (authorization, path, init = {}) => {
    const request = new Request(`${TEST_ORIGIN}${path}`, {
      ...init,
      headers: {...init.headers, ...(authorization ? {Authorization: authorization} : {}), Origin: TEST_ORIGIN, 'CF-Connecting-IP': '192.0.2.1'},
    });
    return handleAccountSync(request, runtime, new URL(request.url));
  };
  const token = value => (value ? `Bearer ${value}` : null);
  const device = (storage = new Map()) => new SyncWorldStore({
    storage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
    deviceName: 'Website',
    worldRequest: (value, path, init) => send(token(value), path, init),
    accountRequest: (path, init) => send(authentication.authorization, path, init),
    onChange() {},
  });
  const minecraft = async (worldName = null, packName = 'Example Pack') => (await (await send(null, '/api/sync/worlds', {
    method: 'POST', headers: {'Content-Type': 'application/json'},
    body: JSON.stringify({deviceName: 'Minecraft', minecraftVersion: '1.20.1', packName, worldName}),
  })).json());
  const engine = (owner, authorization) => new TreeSyncEngine({
    userId: owner, source: 'web', storage: null, newId: randomUUID, onChange() {},
    setTimer: () => 0, clearTimer() {}, request: (path, init) => send(authorization, path, init),
  });
  const hub = worlds => {
    const made = new TreeSyncHub();
    for (const world of worlds) made.add({key: world.id, worldId: world.id, engine: engine(world.id, token(world.token))});
    return made;
  };
  return {...d1, send, token, device, minecraft, engine, hub};
}

test('a typed code is tidied into the two halves the game shows', () => {
  assert.equal(tidyCode('bcdf'), 'BCDF');
  assert.equal(tidyCode('bcdf2345'), 'BCDF-2345');
  assert.equal(tidyCode('bcdfg 23456'), 'BCDFG-23456');
  assert.equal(tidyCode('BCDFG-23456789'), 'BCDFG-23456');
  assert.equal(codeIsComplete('BCDF-2345'), true);
  assert.equal(codeIsComplete('BCDFG-2345'), false);
  assert.equal(codeIsComplete('BCDFG-23456'), true);
});

test('a guest syncs with the code alone, and reloads into the same world', async () => {
  const {device, minecraft, hub, send, token} = site();
  const game = await minecraft();
  const storage = new Map();
  const world = await device(storage).connect(game.world.code, null);
  assert.equal(world.guest, true);
  const again = device(storage);
  assert.deepEqual(again.worldForPack(null, PACK), world);
  assert.equal(again.worldForPack(null, {...PACK, displayName: 'Another'}), null);

  const here = hub(again.worlds(null));
  here.setActive(world.id);
  const id = randomUUID();
  here.noteLocal(id, tree('item|lever'));
  await here.sync();
  const inGame = await (await send(token(game.token), '/api/sync/trees')).json();
  assert.equal(inGame.trees[0].id, id);
});

test('a wrong code explains itself and joins nothing', async () => {
  const {device} = site();
  const store = device();
  await assert.rejects(store.connect('BBBBB-BBBBB', null), /No world has that code/);
  assert.deepEqual(store.worlds(null), []);
});

test('an account carries codes to its other devices and takes them away again', async () => {
  const {device, minecraft} = site();
  const [first, second] = [await minecraft(), await minecraft('My World')];
  const laptop = device();
  await laptop.connect(first.world.code, null);
  await laptop.reconcile(TEST_USER_ID);
  await laptop.connect(second.world.code, TEST_USER_ID);

  const phone = device();
  await phone.reconcile(TEST_USER_ID);
  assert.equal(phone.worlds(TEST_USER_ID).length, 2);
  // What the account brought leaves with the account; what was joined here stays here.
  assert.equal(phone.worlds(null).length, 0);
  assert.equal(phone.worlds('someone-else').length, 0);
  assert.deepEqual(laptop.worlds(null).map(world => world.id), [first.world.id]);

  await phone.disconnect(second.world.id, TEST_USER_ID);
  await laptop.reconcile(TEST_USER_ID);
  assert.deepEqual(laptop.worlds(TEST_USER_ID).map(world => world.id), [first.world.id]);
  await phone.reconcile(TEST_USER_ID);
  assert.equal(phone.worlds(TEST_USER_ID).length, 1);
});

test('entering a code twice keeps one connection and one token', async () => {
  const {device, minecraft, sql} = site();
  const game = await minecraft();
  const store = device();
  await store.connect(game.world.code, null);
  await store.connect(game.world.code, null);
  await settle();
  assert.equal(store.worlds(null).length, 1);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_devices').get().n, 2);
});

test('the last world joined is used until another is chosen', async () => {
  const {device, minecraft} = site();
  const store = device();
  const first = await store.connect((await minecraft('One')).world.code, null);
  const second = await store.connect((await minecraft('Two')).world.code, null);
  assert.equal(store.worldForPack(null, PACK).id, second.id);
  store.choose(first);
  assert.equal(store.worldForPack(null, PACK).id, first.id);
  await store.disconnect(first.id, null);
  assert.equal(store.worldForPack(null, PACK).id, second.id);
});

test('trees stay with the owner that has them and new ones go to the world in use', async () => {
  const {device, minecraft, engine, hub} = site();
  const store = device();
  const [mine, other] = [randomUUID(), randomUUID()];
  const account = engine(TEST_USER_ID, authentication.authorization);
  account.noteLocal(mine, tree('item|mine'));
  await account.sync();
  const one = await store.connect((await minecraft('One')).world.code, TEST_USER_ID);
  const two = await store.connect((await minecraft('Two')).world.code, TEST_USER_ID);
  const both = hub([one, two]);
  both.add({key: 'account', worldId: null, engine: account});

  both.setActive(one.id);
  both.noteLocal(other, tree('item|other'));
  await both.sync();
  both.setActive(two.id);
  both.noteLocal(mine, tree('item|mine-edited'));
  both.noteLocal(other, tree('item|other-edited'));
  await both.sync();
  const trees = Object.fromEntries(both.getState().trees.map(entry => [entry.id, entry]));
  assert.equal(trees[mine].worldId, undefined);
  assert.equal(trees[mine].rootKey, 'item|mine-edited');
  assert.equal(trees[other].worldId, one.id);
  assert.equal(trees[other].rootKey, 'item|other-edited');
  assert.equal(both.getState().keptBoth.length, 0);
});

test('without a world for the pack or an account, nothing is uploaded', async () => {
  const {device, minecraft, hub} = site();
  const store = device();
  const world = await store.connect((await minecraft(null, 'Another Pack')).world.code, null);
  const here = hub([world]);
  here.setActive(null);
  here.noteLocal(randomUUID(), tree('item|lever'));
  await here.sync();
  assert.equal(here.getState().trees.length, 0);
  assert.equal(here.getState().pendingCount, 0);
});

test('only the world in use may open a tree by itself', async () => {
  const {device, minecraft, hub, send, token} = site();
  const store = device();
  const games = [await minecraft('One'), await minecraft('Two')];
  const worlds = [];
  for (const game of games) {
    worlds.push(await store.connect(game.world.code, null));
    await send(token(game.token), '/api/sync/trees', {
      method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({changes: [{id: randomUUID(), baseRevision: 0, document: tree('item|lever')}]}),
    });
  }
  const here = hub(worlds);
  here.setActive(worlds[0].id);
  await here.sync();
  const changes = here.takeRemoteChanges();
  assert.equal(changes.length, 2);
  assert.equal(changes.find(change => change.worldId === worlds[0].id).background, undefined);
  assert.equal(changes.find(change => change.worldId === worlds[1].id).background, true);
});

test('a tree the account already brought into the world is not kept twice', async () => {
  const {device, minecraft, engine, hub} = site();
  const store = device();
  const id = randomUUID();
  const account = engine(TEST_USER_ID, authentication.authorization);
  account.noteLocal(id, tree('item|mine'));
  await account.sync();
  const world = await store.connect((await minecraft()).world.code, TEST_USER_ID);
  const here = hub([world]);
  here.setActive(world.id);
  // Reported before the world's own list has arrived.
  here.noteRestored(id, tree('item|mine'));
  await here.sync();
  await here.sync();
  assert.deepEqual(here.getState().trees.map(entry => entry.id), [id]);
  assert.deepEqual(here.getState().keptBoth, []);
});
