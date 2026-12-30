import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {
  MAX_GRAPH_SESSION_SELECTIONS,
  graphSessionStorageKey,
  parseGraphSession,
  loadGraphSession,
  persistGraphSession,
  serializeGraphSession,
} from './graphSession.ts';

const scope = {slug: 'meatballcraft', publicationId: 'a'.repeat(64)};
const appSource = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');

test('reopens the graph workspace when a saved tree is restored', () => {
  assert.match(
    appSource,
    /ui\.restoreGraph\(session\.rootKey, session\.direction, session\.buildId\);\s*if \(!ui\.restoredLastTab\) setTab\('graph'\);/u,
  );
});

test('isolates the saved graph by immutable modpack publication', () => {
  assert.equal(
    graphSessionStorageKey(scope),
    `graphSession:v2:meatballcraft:${'a'.repeat(64)}`,
  );
  assert.notEqual(
    graphSessionStorageKey(scope),
    graphSessionStorageKey({...scope, publicationId: 'b'.repeat(64)}),
  );
});

test('saves a tree and reads the same one back', () => {
  const originalStorage = globalThis.localStorage;
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  try {
    assert.equal(loadGraphSession(scope), null);
    const root = {
      id: 'root',
      key: 'item|example:root',
      buildId: 'build',
      ancestors: [],
      source: {id: 'root.s', kind: 'recipe', ref: [1, 2], inputs: []},
    };
    assert.equal(persistGraphSession(scope, root, 'inputs'), true);
    assert.deepEqual([...values.keys()], [graphSessionStorageKey(scope)]);
    assert.deepEqual(loadGraphSession(scope), serializeGraphSession(root, 'inputs'));
  } finally {
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});

test('serializes only expanded source identities and tree paths', () => {
  const root = {
    id: 'root',
    key: 'item|example:machine',
    productionPlan: {amount: 128, windowSeconds: 120, cycleSeconds: 2.5},
    ancestors: [],
    source: {
      id: 'root.s',
      kind: 'recipe',
      ref: [2, 4],
      allowFluidTransfer: true,
      ingredientSelections: {
        'item|example:copper': 'item|example:annealed-copper',
      },
      inputs: [
        {
          id: 'root.s.0',
          key: 'item|example:ore',
          ancestors: ['item|example:machine'],
          source: {
            id: 'root.s.0.s',
            kind: 'block',
            blockKey: 'block|example:ore',
            inputs: [],
          },
        },
        {
          id: 'root.s.1',
          key: 'item|example:catalyst',
          ancestors: ['item|example:machine'],
        },
      ],
    },
  };
  assert.deepEqual(serializeGraphSession(root, 'inputs'), {
    version: 2,
    rootKey: 'item|example:machine',
    direction: 'inputs',
    productionPlan: {amount: 128, windowSeconds: 120, cycleSeconds: 2.5},
    selections: [
      {
        path: [],
        itemKey: 'item|example:machine',
        source: {
          kind: 'recipe',
          ref: [2, 4],
          allowFluidTransfer: true,
          ingredientSelections: {
            'item|example:copper': 'item|example:annealed-copper',
          },
        },
      },
      {
        path: [0],
        itemKey: 'item|example:ore',
        source: {kind: 'block', blockKey: 'block|example:ore'},
      },
    ],
  });
});

test('rejects invalid production planning bounds', () => {
  assert.throws(
    () =>
      parseGraphSession(
        JSON.stringify({
          version: 2,
          rootKey: 'item|example:root',
          direction: 'inputs',
          productionPlan: {amount: 0, windowSeconds: 60},
          selections: [],
        }),
      ),
    /invalid production plan/,
  );
});

test('parses a validated output-directed saved graph', () => {
  const session = {
    version: 2,
    rootKey: 'item|example:input',
    direction: 'outputs',
    selections: [
      {
        path: [],
        itemKey: 'item|example:input',
        source: {kind: 'recipe', ref: [3, 7]},
      },
      {
        path: [0],
        itemKey: 'item|example:output',
        source: {kind: 'mob', mobId: 'example:mob'},
      },
    ],
  };
  assert.deepEqual(parseGraphSession(JSON.stringify(session)), session);
});

test('persists a deferred duplicate recipe without expanding its descendants', () => {
  const root = {
    id: 'root',
    key: 'item|example:machine',
    ancestors: [],
    source: {
      id: 'root.s',
      kind: 'recipe',
      ref: [2, 4],
      inputs: [
        {
          id: 'root.s.0',
          key: 'item|example:shared',
          ancestors: ['item|example:machine'],
          deferredRecipeExpansion: {
            ref: [5, 6],
            ingredientSelections: {'item|example:tag': 'item|example:member'},
          },
        },
      ],
    },
  };
  const session = serializeGraphSession(root, 'inputs');
  assert.deepEqual(session.selections[1], {
    path: [0],
    itemKey: 'item|example:shared',
    source: {
      kind: 'recipe',
      ref: [5, 6],
      ingredientSelections: {'item|example:tag': 'item|example:member'},
    },
    deferred: true,
  });
  assert.deepEqual(parseGraphSession(JSON.stringify(session)), session);
});

test('rejects malformed, duplicated, and orphaned expansion paths', () => {
  assert.throws(
    () => parseGraphSession('{"version":2,"rootKey":"x","direction":"inputs","selections":{} }'),
    /storage contract/,
  );
  const root = {
    path: [],
    itemKey: 'item|example:root',
    source: {kind: 'recipe', ref: [0, 0]},
  };
  assert.throws(
    () =>
      parseGraphSession(
        JSON.stringify({
          version: 2,
          rootKey: 'item|example:root',
          direction: 'inputs',
          selections: [root, root],
        }),
      ),
    /repeats a selected node path/,
  );
  assert.throws(
    () =>
      parseGraphSession(
        JSON.stringify({
          version: 2,
          rootKey: 'item|example:root',
          direction: 'inputs',
          selections: [{...root, path: [1]}],
        }),
      ),
    /expanded parent/,
  );
});

test('rejects a deferred root or descendants beneath a deferred recipe', () => {
  const deferredRoot = {
    path: [],
    itemKey: 'item|example:root',
    source: {kind: 'recipe', ref: [0, 0]},
    deferred: true,
  };
  assert.throws(
    () =>
      parseGraphSession(
        JSON.stringify({
          version: 2,
          rootKey: 'item|example:root',
          direction: 'inputs',
          selections: [deferredRoot],
        }),
      ),
    /root cannot be a deferred/,
  );
  assert.throws(
    () =>
      parseGraphSession(
        JSON.stringify({
          version: 2,
          rootKey: 'item|example:root',
          direction: 'inputs',
          selections: [
            {
              path: [],
              itemKey: 'item|example:root',
              source: {kind: 'recipe', ref: [0, 0]},
            },
            {
              path: [0],
              itemKey: 'item|example:shared',
              source: {kind: 'recipe', ref: [1, 1]},
              deferred: true,
            },
            {
              path: [0, 0],
              itemKey: 'item|example:child',
              source: {kind: 'recipe', ref: [2, 2]},
            },
          ],
        }),
      ),
    /expanded parent/,
  );
});

test('a tree too large to save keeps the last save and never throws at the screen', () => {
  const originalStorage = globalThis.localStorage;
  const originalError = console.error;
  const values = new Map();
  globalThis.localStorage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  };
  console.error = () => {};
  const expanded = (id, inputs) => ({
    id,
    key: `item|example:${id}`,
    ancestors: [],
    source: {id: `${id}.s`, kind: 'recipe', ref: [0, 1], inputs},
  });
  // Two levels, because no single recipe may have this many ingredients.
  const wide = count => {
    const leaves = Array.from({length: count - 2}, (_, index) => expanded(`n${index}`, []));
    return expanded('root', [expanded('branch', leaves.splice(0, 4096)), ...leaves]);
  };
  let deep = expanded('leaf', []);
  for (let level = 0; level < 70; level += 1) deep = expanded(`d${level}`, [deep]);
  try {
    // More than an account accepts, which used to be the limit here as well.
    assert.equal(persistGraphSession(scope, wide(MAX_GRAPH_SESSION_SELECTIONS), 'inputs'), true);
    const saved = values.get(graphSessionStorageKey(scope));
    assert.equal(parseGraphSession(saved).selections.length, MAX_GRAPH_SESSION_SELECTIONS);
    assert.equal(persistGraphSession(scope, wide(MAX_GRAPH_SESSION_SELECTIONS + 1), 'inputs'), false);
    assert.equal(persistGraphSession(scope, deep, 'inputs'), false);
    assert.equal(values.get(graphSessionStorageKey(scope)), saved);
    globalThis.localStorage.setItem = () => { throw new Error('Quota exceeded'); };
    assert.equal(persistGraphSession(scope, wide(2), 'inputs'), false);
  } finally {
    console.error = originalError;
    if (originalStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = originalStorage;
  }
});
