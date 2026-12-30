import assert from 'node:assert/strict';
import test from 'node:test';
import {sqliteD1} from './testD1.mjs';

const {handleSharedTrees, sharedTreeRedirect} = await import('./sharedTrees.ts');
const ORIGIN = 'https://tree.example';

function tree(rootKey = 'item|minecraft:piston', createdAt = '2026-12-05T00:00:00.000Z') {
  return {
    format: 'minecraft-recipe-tree', version: 1, createdAt,
    pack: {minecraftVersion: '1.20.1', name: 'Example Pack'}, rootKey, direction: 'inputs', selections: [],
  };
}

function site() {
  const d1 = sqliteD1();
  const call = async (path = '', {method = 'GET', body, origin, ip = '192.0.2.10'} = {}) => {
    const headers = {'CF-Connecting-IP': ip};
    if (origin) headers.Origin = origin;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const request = new Request(`${ORIGIN}/api/shared-trees${path}`, {
      method, headers, body: body === undefined ? undefined : JSON.stringify(body),
    });
    const response = await handleSharedTrees(request, {DB: d1.DB}, new URL(request.url));
    return {status: response.status, body: await response.json()};
  };
  const share = (document, options = {}) => call('', {method: 'POST', body: {document}, ...options});
  return {...d1, call, share};
}

test('a tree gets one link that anyone can open', async () => {
  const {call, share} = site();
  const made = await share(tree());
  assert.equal(made.status, 200);
  assert.match(made.body.url, /^https:\/\/tree\.example\/t\/[A-Z2-9]{10}$/);
  assert.deepEqual((await call(`/${made.body.code}`)).body.document, tree());
  // Written out again later, it is still the same tree.
  const again = await share(tree(undefined, '2026-12-06T00:00:00.000Z'), {origin: ORIGIN});
  assert.equal(again.body.url, made.body.url);
  assert.notEqual((await share(tree('item|minecraft:lever'))).body.code, made.body.code);
});

test('links refuse other websites, anything that is not a tree, and floods', async () => {
  const {call, share} = site();
  assert.equal((await share(tree(), {origin: 'https://evil.example'})).status, 403);
  assert.equal((await share({hello: 'world'})).status, 400);
  assert.equal((await call('/BBBBBBBBBB')).status, 404);
  assert.equal((await call('/../../x')).status, 404);
  for (let index = 0; index < 40; index += 1) assert.equal((await share(tree())).status, 200);
  assert.equal((await share(tree())).status, 429);
  assert.equal((await share(tree(), {ip: '192.0.2.99'})).status, 200);
});

test('a link nobody opens for half a year is cleared', async () => {
  const {call, share, sql} = site();
  const old = (await share(tree())).body.code;
  const used = (await share(tree('item|b'))).body.code;
  sql.exec(`UPDATE shared_trees SET opened_at = opened_at - ${181 * 24 * 60 * 60 * 1000}`);
  await call(`/${used}`);
  await share(tree('item|c'));
  assert.equal((await call(`/${old}`)).status, 404);
  assert.equal((await call(`/${used}`)).status, 200);
});

test('the short address hands only a well-formed code to the app', () => {
  const target = path => sharedTreeRedirect(new URL(path, ORIGIN)).headers.get('location');
  assert.equal(target('/t/bcdfghjkmn'), `${ORIGIN}/?tree=BCDFGHJKMN`);
  assert.equal(target('/t/<script>'), `${ORIGIN}/`);
});
