import assert from 'node:assert/strict';
import test from 'node:test';
import {randomUUID} from 'node:crypto';
import {sqliteD1} from '../../worker/testD1.mjs';
import {TEST_ORIGIN, supabaseTestAuthentication} from '../../worker/testSupabaseAuth.mjs';
import {
  TreeSyncEngine,
  livePollDelay,
  portableTreeFingerprint,
  treeSyncStorageKey,
} from './treeSyncEngine.ts';

const {handleAccountSync} = await import('../../worker/accountSync.ts');
const authentication = await supabaseTestAuthentication();
test.after(() => authentication.restoreFetch());

function tree(rootKey, selections = [['a']], extra = {}) {
  return {
    format: 'minecraft-recipe-tree',
    version: 1,
    createdAt: new Date().toISOString(),
    pack: {minecraftVersion: '1.20.1', name: 'Example Pack', version: '1', slug: 'example', publicationId: 'a'.repeat(64)},
    rootKey,
    direction: 'inputs',
    selections: selections.map(([recipe, ...path]) => ({
      path,
      itemKey: path.length === 0 ? rootKey : `item|child${path.join('_')}`,
      source: {kind: 'recipe', recipeKey: `minecraft:crafting|${recipe}`, ref: [0, 1]},
    })),
    ...extra,
  };
}

/** One account on a real handler; each device has its own storage, like a phone and a browser. */
function account() {
  const d1 = sqliteD1();
  const runtime = {...authentication.runtime, DB: d1.DB};
  const network = {online: true, requests: 0};
  const device = (source = 'web', storage = new Map()) => {
    const timers = [];
    const changes = {count: 0};
    const engine = new TreeSyncEngine({
      userId: 'user-1',
      source,
      storage: {getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value)},
      newId: randomUUID,
      onChange: () => { changes.count += 1; },
      setTimer: (callback, delayMs) => { const timer = {callback, delayMs}; timers.push(timer); return timer; },
      clearTimer: timer => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); },
      async request(path, init = {}) {
        if (!network.online) throw new TypeError('Network request failed');
        network.requests += 1;
        const request = new Request(`${TEST_ORIGIN}${path}`, {
          ...init,
          headers: {...init.headers, Authorization: authentication.authorization, Origin: TEST_ORIGIN},
        });
        return handleAccountSync(request, runtime, new URL(request.url));
      },
    });
    return {engine, storage, timers, changes};
  };
  return {...d1, network, device};
}

test('fingerprints ignore timestamps, publications and recipe indexes but not content', () => {
  const base = tree('item|piston', [['a'], ['b', 0]]);
  const rewritten = {
    ...base,
    createdAt: '2001-01-01T00:00:00.000Z',
    pack: {minecraftVersion: '1.20.1'},
    selections: [...base.selections].reverse().map(selection => ({
      source: {recipeKey: selection.source.recipeKey, kind: 'recipe'},
      itemKey: selection.itemKey,
      path: selection.path,
    })),
  };
  assert.equal(portableTreeFingerprint(base), portableTreeFingerprint(rewritten));
  assert.notEqual(portableTreeFingerprint(base), portableTreeFingerprint(tree('item|piston', [['a'], ['c', 0]])));
  assert.notEqual(portableTreeFingerprint(base), portableTreeFingerprint({...base, productionPlan: {amount: 2, windowSeconds: 1}}));
  assert.notEqual(portableTreeFingerprint(base), portableTreeFingerprint({...base, direction: 'outputs'}));
  assert.throws(() => portableTreeFingerprint({}));
});

test('a tree built on one device is listed on another and opens with its document', async () => {
  const {device, sql} = account();
  const phone = device('ios');
  const browser = device('web');
  const build = randomUUID();
  phone.engine.noteLocal(build, tree('item|piston'));
  assert.equal(phone.engine.getState().pendingCount, 1);
  assert.equal(phone.timers.length, 1, 'an edit schedules its own upload');
  await phone.engine.sync();
  assert.deepEqual([phone.engine.getState().status, phone.engine.getState().pendingCount], ['idle', 0]);
  // The device that wrote a tree is never asked to reopen it.
  assert.deepEqual(phone.engine.takeRemoteChanges(), []);

  await browser.engine.sync();
  const offered = browser.engine.takeRemoteChanges();
  assert.deepEqual(offered.map(entry => [entry.id, entry.rootKey, entry.source, entry.packName]), [[build, 'item|piston', 'ios', 'Example Pack']]);
  assert.deepEqual(browser.engine.takeRemoteChanges(), [], 'each change is offered once');
  const fetched = await browser.engine.fetchDocument(build);
  assert.equal(fetched.revision, 1);
  assert.equal(fetched.document.rootKey, 'item|piston');
  assert.equal(await browser.engine.fetchDocument(randomUUID()), null);
  sql.close();
});

test('re-serializing an applied tree never uploads, but a real edit does', async () => {
  const {device, sql, network} = account();
  const game = device('web');
  const phone = device('ios');
  const id = randomUUID();
  game.engine.noteLocal(id, tree('item|piston', [['a'], ['b', 0], ['c', 1]]));
  await game.engine.sync();
  await phone.engine.sync();
  const [offered] = phone.engine.takeRemoteChanges();
  const buildId = phone.engine.buildIdForTree(offered.id);
  assert.equal(buildId, id);
  phone.engine.expectBaseline(offered.id, offered.revision);
  // The phone could not represent one branch; its own serialization is smaller than the original.
  const lossy = tree('item|piston', [['a'], ['b', 0]]);
  phone.engine.noteLocal(buildId, lossy);
  assert.equal(phone.engine.getState().pendingCount, 0);
  phone.engine.noteLocal(buildId, {...lossy, createdAt: '2030-01-01T00:00:00.000Z'});
  assert.equal(phone.engine.getState().pendingCount, 0);
  const before = network.requests;
  await phone.engine.sync();
  assert.equal(sql.prepare('SELECT revision FROM account_trees').get().revision, 1, 'the original is untouched');
  assert.ok(network.requests > before);

  phone.engine.noteLocal(buildId, tree('item|piston', [['a'], ['b', 0], ['d', 1]]));
  assert.equal(phone.engine.getState().pendingCount, 1);
  await phone.engine.sync();
  assert.equal(sql.prepare('SELECT revision, source FROM account_trees').get().revision, 2);
  // Editing back to the uploaded content while nothing is in flight leaves nothing to send.
  phone.engine.noteLocal(buildId, tree('item|piston', [['a'], ['b', 0], ['e', 1]]));
  phone.engine.noteLocal(buildId, tree('item|piston', [['a'], ['b', 0], ['d', 1]]));
  assert.equal(phone.engine.getState().pendingCount, 0);
  sql.close();
});

test('reloading a saved tree is not an edit, even when the reload is partial', async () => {
  const {device, sql} = account();
  const phone = device('ios');
  const id = randomUUID();
  const full = tree('item|piston', [['a'], ['b', 0], ['c', 1]]);
  phone.engine.noteLocal(id, full);
  await phone.engine.sync();
  phone.engine.dispose();

  // Next launch: a branch fails to load, so the restored tree is smaller than the saved one.
  const relaunched = device('ios', phone.storage);
  relaunched.engine.noteRestored(id, tree('item|piston', [['a'], ['b', 0]]));
  assert.equal(relaunched.engine.getState().pendingCount, 0);
  await relaunched.engine.sync();
  assert.match(sql.prepare('SELECT document FROM account_trees').get().document, /minecraft:crafting\|c/u);
  // A later real edit is measured against what actually loaded.
  relaunched.engine.noteLocal(id, tree('item|piston', [['a'], ['b', 0]]));
  assert.equal(relaunched.engine.getState().pendingCount, 0);
  relaunched.engine.noteLocal(id, tree('item|piston', [['a'], ['b', 0], ['z', 1]]));
  assert.equal(relaunched.engine.getState().pendingCount, 1);

  // A restored tree the account has never seen is new, and an unsent edit survives a restart.
  const fresh = randomUUID();
  relaunched.engine.noteRestored(fresh, tree('item|new'));
  assert.equal(relaunched.engine.getState().pendingCount, 2);
  relaunched.engine.noteRestored(id, tree('item|piston', [['a']]));
  assert.equal(relaunched.engine.getState().pendingCount, 2);
  await relaunched.engine.sync();
  assert.match(sql.prepare('SELECT document FROM account_trees WHERE tree_id = ?').get(id).document, /minecraft:crafting\|z/u);
  sql.close();
});

test('offline edits wait in the outbox, survive a restart and upload later', async () => {
  const {device, sql, network} = account();
  const phone = device('ios');
  const id = randomUUID();
  network.online = false;
  phone.engine.noteLocal(id, tree('item|piston'));
  await phone.engine.sync();
  assert.equal(phone.engine.getState().status, 'offline');
  assert.match(phone.engine.getState().message, /Offline/u);
  assert.equal(phone.timers.at(-1).delayMs, 15_000, 'an unsent edit schedules a retry');
  phone.engine.dispose();

  const restarted = device('ios', phone.storage);
  assert.equal(restarted.engine.getState().pendingCount, 1);
  network.online = true;
  await restarted.engine.sync();
  assert.deepEqual([restarted.engine.getState().status, restarted.engine.getState().pendingCount], ['idle', 0]);
  assert.equal(JSON.parse(sql.prepare('SELECT document FROM account_trees').get().document).rootKey, 'item|piston');
  sql.close();
});

test('simultaneous edits keep both versions as separate trees', async () => {
  const {device, sql} = account();
  const game = device('web');
  const phone = device('ios');
  const id = randomUUID();
  game.engine.noteLocal(id, tree('item|piston', [['a']]));
  await game.engine.sync();
  await phone.engine.sync();
  phone.engine.takeRemoteChanges();
  phone.engine.expectBaseline(id, 1);
  phone.engine.noteLocal(id, tree('item|piston', [['a']]));

  // Both devices edit revision 1 without seeing each other.
  game.engine.noteLocal(id, tree('item|piston', [['a'], ['game', 0]]));
  phone.engine.noteLocal(id, tree('item|piston', [['a'], ['phone', 0]]));
  await game.engine.sync();
  await phone.engine.sync();

  const rows = sql.prepare('SELECT tree_id, document FROM account_trees ORDER BY revision').all();
  assert.equal(rows.length, 2);
  assert.equal(rows[0].tree_id, id);
  assert.match(rows[0].document, /game/u);
  assert.match(rows[1].document, /phone/u);
  assert.notEqual(rows[1].tree_id, id);
  assert.deepEqual(phone.engine.getState().keptBoth, ['item|piston']);
  assert.equal(phone.engine.getState().pendingCount, 0);
  // The phone's open build now saves to its copy; the original is offered so it can be opened too.
  assert.equal(phone.engine.treeIdForBuild(id), rows[1].tree_id);
  const offered = phone.engine.takeRemoteChanges();
  assert.deepEqual(offered.map(entry => entry.id), [id]);
  assert.notEqual(phone.engine.buildIdForTree(id), id, 'the original needs a different local build ID');
  assert.equal(phone.engine.treeIdForBuild(phone.engine.buildIdForTree(id)), id);
  phone.engine.acknowledgeKeptBoth();
  assert.deepEqual(phone.engine.getState().keptBoth, []);

  // Later phone edits go to the copy at its own revision, with no further conflict.
  phone.engine.noteLocal(id, tree('item|piston', [['a'], ['phone', 0], ['more', 1]]));
  await phone.engine.sync();
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_trees').get().n, 2);
  assert.match(sql.prepare('SELECT document FROM account_trees WHERE tree_id = ?').get(rows[1].tree_id).document, /more/u);
  sql.close();
});

test('deletions propagate, and an edit made elsewhere outlives a stale deletion', async () => {
  const {device, sql} = account();
  const game = device('web');
  const phone = device('ios');
  const kept = randomUUID();
  const removed = randomUUID();
  game.engine.noteLocal(kept, tree('item|kept'));
  game.engine.noteLocal(removed, tree('item|removed'));
  await game.engine.sync();
  await phone.engine.sync();
  assert.equal(phone.engine.getState().trees.length, 2);

  phone.engine.deleteTree(removed);
  assert.deepEqual(phone.engine.getState().trees.map(entry => entry.id), [kept]);
  await phone.engine.sync();
  await game.engine.sync();
  assert.deepEqual(game.engine.getState().trees.map(entry => entry.id), [kept]);

  // The game edits `kept` while the phone, not having seen that, deletes it.
  game.engine.noteLocal(kept, tree('item|kept', [['a'], ['newer', 0]]));
  await game.engine.sync();
  phone.engine.deleteTree(kept);
  await phone.engine.sync();
  assert.equal(sql.prepare('SELECT deleted FROM account_trees WHERE tree_id = ?').get(kept).deleted, 0);
  assert.deepEqual(phone.engine.getState().trees.map(entry => entry.id), [kept]);
  assert.equal(phone.engine.getState().pendingCount, 0);

  // A tree that never reached the account is deleted without a request.
  const local = randomUUID();
  phone.engine.noteLocal(local, tree('item|local'));
  phone.engine.deleteTree(local);
  assert.equal(phone.engine.getState().pendingCount, 0);
  sql.close();
});

test('an edit of a tree deleted elsewhere is saved again as its own tree', async () => {
  const {device, sql} = account();
  const game = device('web');
  const phone = device('ios');
  const id = randomUUID();
  game.engine.noteLocal(id, tree('item|piston'));
  await game.engine.sync();
  await phone.engine.sync();
  phone.engine.expectBaseline(id, 1);
  phone.engine.noteLocal(id, tree('item|piston'));
  game.engine.deleteTree(id);
  await game.engine.sync();
  phone.engine.noteLocal(id, tree('item|piston', [['a'], ['phone', 0]]));
  await phone.engine.sync();
  const live = sql.prepare('SELECT tree_id, document FROM account_trees WHERE deleted = 0').all();
  assert.equal(live.length, 1);
  assert.notEqual(live[0].tree_id, id);
  assert.match(live[0].document, /phone/u);
  assert.deepEqual(phone.engine.getState().keptBoth, [], 'nothing was duplicated, so nothing to announce');
  sql.close();
});

test('each account has its own outbox on a shared device', async () => {
  const {device} = account();
  const first = device('web');
  first.engine.noteLocal(randomUUID(), tree('item|private'));
  assert.ok(first.storage.has(treeSyncStorageKey('user-1')));
  assert.notEqual(treeSyncStorageKey('user-1'), treeSyncStorageKey('user-2'));
  assert.deepEqual([...first.storage.keys()], [treeSyncStorageKey('user-1')]);
});

test('empty trees are not uploaded and legacy build IDs get a stable account ID', async () => {
  const {device, sql} = account();
  const phone = device('ios');
  phone.engine.noteLocal(randomUUID(), tree('item|starter', []));
  assert.equal(phone.engine.getState().pendingCount, 0);
  const legacy = 'mb3k2x1-9f8e7d';
  const treeId = phone.engine.treeIdForBuild(legacy);
  assert.match(treeId, /^[0-9a-f-]{36}$/u);
  assert.equal(phone.engine.treeIdForBuild(legacy), treeId);
  phone.engine.noteLocal(legacy, tree('item|legacy'));
  await phone.engine.sync();
  assert.equal(sql.prepare('SELECT tree_id FROM account_trees').get().tree_id, treeId);
  sql.close();
});

test('an expired session reports an error without scheduling pointless retries', async () => {
  const d1 = sqliteD1();
  const timers = [];
  const engine = new TreeSyncEngine({
    userId: 'user-1',
    source: 'web',
    storage: null,
    newId: randomUUID,
    onChange() {},
    setTimer: (callback, delayMs) => { timers.push(delayMs); return delayMs; },
    clearTimer() {},
    request: async path => handleAccountSync(new Request(`${TEST_ORIGIN}${path}`), {...authentication.runtime, DB: d1.DB}, new URL(`${TEST_ORIGIN}${path}`)),
  });
  await engine.sync();
  assert.equal(engine.getState().status, 'error');
  assert.match(engine.getState().message, /Sign in again/u);
  assert.deepEqual(timers, []);
  d1.sql.close();
});

test('concurrent sync calls share one run and corrupt storage starts clean', async () => {
  const {device, network} = account();
  const storage = new Map([[treeSyncStorageKey('user-1'), '{not json']]);
  const phone = device('ios', storage);
  assert.equal(phone.engine.getState().pendingCount, 0);
  const before = network.requests;
  await Promise.all([phone.engine.sync(), phone.engine.sync()]);
  // One pull for the shared run, then exactly one follow-up run for the call that arrived mid-flight.
  await phone.engine.sync();
  assert.ok(network.requests - before <= 3, `made ${network.requests - before} requests`);
});

test('a tree the app opened by itself reaches the account only once it is edited', async () => {
  const {device, sql} = account();
  const storage = new Map();
  const phone = device('ios', storage);
  const starter = randomUUID();
  phone.engine.noteUntouched(starter, tree('item|starter', [['auto']]));
  await phone.engine.sync();
  assert.equal(phone.engine.getState().pendingCount, 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM account_trees').get().n, 0);

  // The next launch restores the same starter from its saved session: still not an edit.
  const relaunched = device('ios', storage);
  relaunched.engine.noteRestored(starter, tree('item|starter', [['auto']]));
  assert.equal(relaunched.engine.getState().pendingCount, 0);

  relaunched.engine.noteLocal(starter, tree('item|starter', [['auto'], ['chosen', 0]]));
  await relaunched.engine.sync();
  const saved = sql.prepare('SELECT tree_id, revision FROM account_trees').get();
  assert.equal(saved.tree_id, starter);
  assert.equal(relaunched.engine.appliedRevision(starter), saved.revision);
  sql.close();
});

test('a regular check is silent until something changes, and brings in other devices\' edits', async () => {
  const {device, network, sql} = account();
  const game = device('web');
  const phone = device('ios');
  await phone.engine.sync();
  phone.changes.count = 0;
  network.requests = 0;
  await phone.engine.poll();
  assert.deepEqual([phone.changes.count, network.requests], [0, 1], 'nothing new: one request, no redraw');

  const id = randomUUID();
  game.engine.noteLocal(id, tree('item|piston', [['a']]));
  await game.engine.sync();
  await phone.engine.poll();
  assert.ok(phone.changes.count > 0);
  assert.deepEqual(phone.engine.takeRemoteChanges().map(change => change.id), [id]);

  network.online = false;
  await phone.engine.poll();
  assert.equal(phone.engine.getState().status, 'offline');
  phone.changes.count = 0;
  await phone.engine.poll();
  assert.equal(phone.changes.count, 0, 'still offline is not news');
  network.online = true;
  await phone.engine.poll();
  assert.deepEqual([phone.engine.getState().status, phone.changes.count], ['idle', 1]);

  // A waiting edit already has its upload scheduled; a check must not cut its quiet period short.
  phone.engine.noteLocal(randomUUID(), tree('item|torch', [['t']]));
  network.requests = 0;
  await phone.engine.poll();
  assert.equal(network.requests, 0);
  sql.close();
});

test('checks slow down when idle or offline', () => {
  assert.equal(livePollDelay('idle', 0), 10_000);
  assert.equal(livePollDelay('idle', 11 * 60_000), 60_000);
  assert.equal(livePollDelay('offline', 0), 60_000);
});

test('a tree too large for the account stays queued without holding up the others', async () => {
  const {device, sql, network} = account();
  const {engine, changes} = device('web');
  const large = randomUUID();
  const small = randomUUID();
  const children = count => Array.from({length: count}, (_, index) => ['a', index]);
  engine.noteLocal(large, tree('item|creative_tank', [['a'], ...children(2048)]));
  engine.noteLocal(small, tree('item|piston'));
  await engine.sync();
  const state = engine.getState();
  assert.equal(state.status, 'idle');
  assert.match(state.message, /too large to sync/u);
  assert.equal(engine.hasPending(large), true, 'still unsynced work, so nothing may replace it');
  assert.equal(engine.hasPending(small), false);
  assert.deepEqual(state.trees.map(entry => entry.id), [small]);

  // Waiting for an edit is not worth announcing or uploading on every check.
  const before = {changes: changes.count, requests: network.requests};
  await engine.poll();
  assert.equal(changes.count, before.changes);
  assert.equal(network.requests, before.requests + 1);

  // The server's own limit is the same one, so a tree exactly at it goes through.
  engine.noteLocal(large, tree('item|creative_tank', [['a'], ...children(2047)]));
  await engine.sync();
  assert.deepEqual([engine.getState().message, engine.hasPending(large)], [null, false]);
  sql.close();
});
