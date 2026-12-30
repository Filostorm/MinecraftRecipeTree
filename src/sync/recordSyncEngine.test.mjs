import assert from 'node:assert/strict';
import test from 'node:test';
import {sqliteD1} from '../../worker/testD1.mjs';
import {TEST_ORIGIN, supabaseTestAuthentication} from '../../worker/testSupabaseAuth.mjs';
import {RecordSyncEngine, recordSyncStorageKey} from './recordSyncEngine.ts';
import {settingsAdapter, isSyncedSetting} from './syncedSettings.ts';

const {handleAccountSync} = await import('../../worker/accountSync.ts');
const authentication = await supabaseTestAuthentication();
test.after(() => authentication.restoreFetch());

const PACK = {minecraftVersion: '1.20.1', name: 'Example Pack'};
const OTHER_PACK = {minecraftVersion: '1.12.2', name: 'Example Pack'};

/** A Web Storage double with enumeration, like a browser's localStorage. */
function webStorage(entries = {}) {
  const map = new Map(Object.entries(entries));
  return {
    map,
    getItem: key => map.get(key) ?? null,
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    get length() { return map.size; },
    key: index => [...map.keys()][index] ?? null,
  };
}

function account() {
  const d1 = sqliteD1();
  const runtime = {...authentication.runtime, DB: d1.DB};
  const network = {online: true, authorization: authentication.authorization};
  const device = (source = 'web', storage = webStorage()) => {
    const timers = [];
    const remote = [];
    const engine = new RecordSyncEngine({
      userId: 'user-1',
      source,
      storage,
      settings: settingsAdapter(storage),
      onRemote: change => remote.push(change),
      setTimer: (callback, delayMs) => { const timer = {callback, delayMs}; timers.push(timer); return timer; },
      clearTimer: timer => { const index = timers.indexOf(timer); if (index >= 0) timers.splice(index, 1); },
      async request(path, init = {}) {
        if (!network.online) throw new TypeError('Network request failed');
        const request = new Request(`${TEST_ORIGIN}${path}`, {
          ...init,
          headers: {...init.headers, Authorization: network.authorization, Origin: TEST_ORIGIN},
        });
        return handleAccountSync(request, runtime, new URL(request.url));
      },
    });
    return {engine, storage, timers, remote};
  };
  return {...d1, network, device};
}

const recipe = key => ({kind: 'recipe', recipeKey: `minecraft:crafting|${key}`});

test('only viewer look-and-build settings are synced', () => {
  for (const key of ['graphCompactMode', 'graphRadialLayout', 'graphUseByproducts', 'graphExpandRecipesOnce',
    'minecraft-recipe-tree-theme', 'minecraft-recipe-tree-font', 'collapsedRecipeCategories:v1',
    'hiddenRecipeStages:v1:gt-new-horizons']) {
    assert.ok(isSyncedSetting(key), key);
  }
  for (const key of ['contentZoom', 'interfaceZoom', 'activeTab', 'graphLowDetail', 'hiddenRecipeStages:v1:../x',
    'minecraft-recipe-tree-published-catalog-cache', 'recordSync:v1:user-1', 'treeSync:v1:user-1']) {
    assert.ok(!isSyncedSetting(key), key);
  }
  const storage = webStorage({graphCompactMode: 'yes'});
  const adapter = settingsAdapter(storage);
  assert.equal(adapter.read('graphCompactMode'), null, 'an unusable stored value is not sent');
  assert.equal(adapter.write('minecraft-recipe-tree-theme', 'neon'), false);
  assert.equal(adapter.write('hiddenRecipeStages:v1:pack', '{"version":1,"hidden":["stage_a"]}'), true);
});

test('a recipe choice made on one device reaches another, and clearing it is synced too', async () => {
  const {device} = account();
  const phone = device('ios');
  const browser = device('web');
  phone.engine.noteChoice(PACK, 'item|minecraft:piston', recipe('piston'));
  phone.engine.noteChoice(OTHER_PACK, 'item|minecraft:piston', {kind: 'mob', mobId: 'minecraft:zombie'});
  assert.equal(phone.engine.getStatus().pendingCount, 2);
  assert.equal(phone.timers.length, 1, 'a choice schedules its own upload');
  await phone.engine.sync();
  assert.equal(phone.engine.getStatus().pendingCount, 0);
  assert.deepEqual(phone.engine.choicesForPack(PACK).map(choice => choice.mine), [true],
    'the device that made a choice has nothing to apply');

  await browser.engine.sync();
  assert.deepEqual(browser.remote, [{choices: true, settings: []}]);
  const [choice] = browser.engine.choicesForPack(PACK);
  assert.deepEqual(choice.value, recipe('piston'));
  assert.equal(choice.itemKey, 'item|minecraft:piston');
  assert.equal(choice.mine, false);
  assert.deepEqual(browser.engine.choicesForPack(OTHER_PACK)[0].value, {kind: 'mob', mobId: 'minecraft:zombie'},
    'packs are kept apart by Minecraft version');

  assert.equal(browser.engine.scopeKnown('example:pub-1'), false);
  browser.engine.markApplied('example:pub-1', [['item|minecraft:piston', choice.revision]]);
  assert.equal(browser.engine.appliedRevision('example:pub-1', 'item|minecraft:piston'), choice.revision);

  phone.engine.noteChoice(PACK, 'item|minecraft:piston', null);
  await phone.engine.sync();
  await browser.engine.sync();
  const [cleared] = browser.engine.choicesForPack(PACK);
  assert.equal(cleared.value, null);
  assert.ok(cleared.revision > choice.revision);
});

test('repeating a choice the account already holds sends nothing', async () => {
  const {device} = account();
  const phone = device('ios');
  phone.engine.noteChoice(PACK, 'item|a', recipe('a'));
  await phone.engine.sync();
  phone.engine.noteChoice(PACK, 'item|a', {recipeKey: 'minecraft:crafting|a', kind: 'recipe'});
  phone.engine.noteChoice(PACK, 'item|never-chosen', null);
  assert.equal(phone.engine.getStatus().pendingCount, 0);
});

test('a choice made offline is kept and wins once it reaches the account', async () => {
  const {device, network} = account();
  const phone = device('ios');
  const browser = device('web');
  browser.engine.noteChoice(PACK, 'item|a', recipe('first'));
  await browser.engine.sync();
  network.online = false;
  phone.engine.noteChoice(PACK, 'item|a', recipe('offline'));
  await phone.engine.sync();
  assert.equal(phone.engine.getStatus().status, 'offline');
  assert.equal(phone.engine.getStatus().pendingCount, 1);
  assert.ok(phone.timers.some(timer => timer.delayMs === 15_000), 'an unsent choice retries by itself');
  assert.deepEqual(phone.engine.choicesForPack(PACK), [], 'the waiting local choice is not overridden');
  network.online = true;
  await phone.engine.sync();
  await browser.engine.sync();
  assert.deepEqual(browser.engine.choicesForPack(PACK)[0].value, recipe('offline'));
});

test('settings follow the account; a new device takes the account value, later edits are sent', async () => {
  const {device} = account();
  const laptop = device('web', webStorage({graphCompactMode: '1', 'minecraft-recipe-tree-theme': 'light', contentZoom: '1.5'}));
  await laptop.engine.sync();
  assert.equal(laptop.engine.getStatus().pendingCount, 0);

  const desktop = device('web', webStorage({graphCompactMode: '0', interfaceZoom: '2'}));
  await desktop.engine.sync();
  assert.deepEqual(desktop.remote.map(change => change.settings.sort()), [['graphCompactMode', 'minecraft-recipe-tree-theme']]);
  assert.equal(desktop.storage.getItem('graphCompactMode'), '1', 'the account value replaces the new device value');
  assert.equal(desktop.storage.getItem('minecraft-recipe-tree-theme'), 'light');
  assert.equal(desktop.storage.getItem('interfaceZoom'), '2', 'device-only settings are untouched');

  desktop.storage.setItem('minecraft-recipe-tree-theme', 'dark');
  desktop.engine.noteSettingChanged('minecraft-recipe-tree-theme');
  assert.equal(desktop.timers.length, 1);
  await desktop.engine.sync();
  await laptop.engine.sync();
  assert.equal(laptop.storage.getItem('minecraft-recipe-tree-theme'), 'dark');
  assert.equal(laptop.storage.getItem('contentZoom'), '1.5');
});

test('a setting changed while signed out is sent; an unsent edit is not overwritten by the account', async () => {
  const {device} = account();
  const first = device('web', webStorage({graphRadialLayout: '0'}));
  await first.engine.sync();
  const second = device('ios', webStorage());
  await second.engine.sync();
  assert.equal(second.storage.getItem('graphRadialLayout'), '0');

  // Both change it before either syncs again; the one that reaches the account last wins.
  first.storage.setItem('graphRadialLayout', '1');
  second.storage.setItem('graphRadialLayout', '1');
  second.storage.setItem('graphRadialLayout', '0');
  await first.engine.sync();
  second.storage.setItem('graphRadialLayout', '1');
  await second.engine.sync();
  assert.equal(second.storage.getItem('graphRadialLayout'), '1', 'the local unsent value is kept');
  await first.engine.sync();
  assert.equal(first.storage.getItem('graphRadialLayout'), '1');
});

test('sync progress is kept per account and survives a restart', async () => {
  const {device} = account();
  const storage = webStorage({graphUseByproducts: '0'});
  const browser = device('web', storage);
  browser.engine.noteChoice(PACK, 'item|a', recipe('a'));
  await browser.engine.sync();
  assert.ok(storage.getItem(recordSyncStorageKey('user-1')));
  const restarted = device('web', storage);
  await restarted.engine.sync();
  assert.deepEqual(restarted.remote, [], 'nothing already applied is offered again');
  assert.equal(restarted.engine.getStatus().pendingCount, 0);
});

test('a refused sign-in or code is left for tree sync to explain', async context => {
  const {network, device} = account();
  context.mock.method(console, 'warn', () => {});
  const browser = device();
  await browser.engine.sync();
  network.authorization = 'Bearer mrtv_expired';
  await browser.engine.sync();
  const {status, message} = browser.engine.getStatus();
  assert.deepEqual({status, message}, {status: 'error', message: null});
});
