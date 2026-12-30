import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {createDeferredRecipeSourceResolver} from './expansionOwnership.ts';
import {calculateTreeTotals} from './treeTotals.ts';

const item = (id, key, amount, options = {}) => ({
  id,
  key,
  amount,
  ancestors: [],
  ...options,
});

test('a root production target scales every downstream ingredient by recipe yield', () => {
  const root = item('root', 'item|test:plate', 2, {
    productionPlan: {amount: 25, windowSeconds: 60},
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:plate', 2]]]},
      inputs: [item('root.s.0', 'item|test:ingot', 3)],
    },
  });

  const totals = calculateTreeTotals(root);
  assert.equal(totals.requiredByNode.get('root'), 25);
  assert.equal(totals.requiredByNode.get('root.s.0'), 39);
  assert.equal(totals.inputs[0].amount, 39);
});

test('singleton ingredients sharing an OreDictionary tag remain exact totals', () => {
  const taggedFood = (id, key) =>
    item(id, key, 1, {
      tag: 'ore:listAllFood',
      alternatives: [key],
      variantCount: 1,
    });
  const root = item('root', 'item|avaritia:ultimate_stew', 16, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|avaritia:ultimate_stew', 16]]]},
      inputs: [
        taggedFood('root.s.0', 'item|test:intense_meatball_pasta'),
        taggedFood('root.s.1', 'item|test:burned_enchanted_feather'),
        taggedFood('root.s.2', 'item|test:intense_meatball_pasta'),
        taggedFood('root.s.3', 'item|test:nice_clean_salad'),
      ],
    },
  });

  const totals = calculateTreeTotals(root);
  const inputs = new Map(totals.inputs.map(total => [total.key, total.amount]));
  assert.deepEqual(inputs, new Map([
    ['item|test:intense_meatball_pasta', 2],
    ['item|test:burned_enchanted_feather', 1],
    ['item|test:nice_clean_salad', 1],
  ]));
});

test('fluid output requirements pay for complete recipe cycles', () => {
  const root = item('root', 'fluid|contenttweaker:protodermis', 10_000, {
    productionPlan: {amount: 1, windowSeconds: 1},
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['fluid|contenttweaker:protodermis', 10_000]]]},
      inputs: [item('root.s.0', 'custom|mana', 20_000)],
    },
  });

  const totals = calculateTreeTotals(root);
  assert.equal(totals.requiredByNode.get('root'), 1);
  assert.equal(totals.requiredByNode.get('root.s.0'), 20_000);
  assert.equal(totals.inputs[0].amount, 20_000);
});

test('retained items normalize to one in both the tree and prerequisite totals', () => {
  const catalystA = item('root.s.0', 'item|test:catalyst', 2, {
    nonConsumed: true,
    source: {
      id: 'root.s.0.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:catalyst', 1]]]},
      inputs: [item('root.s.0.s.0', 'item|test:catalyst_core', 2)],
    },
  });
  const catalystB = item('root.s.1', 'item|test:catalyst', 5, {nonConsumed: true});
  const root = item('root', 'item|test:output', 10, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:output', 1]]]},
      inputs: [catalystA, catalystB],
    },
  });

  const totals = calculateTreeTotals(root);
  assert.deepEqual(totals.inputs, [
    {
      key: 'item|test:catalyst_core',
      amount: 2,
      variants: 1,
      tag: undefined,
    },
  ]);
  assert.equal(totals.prerequisites.length, 1);
  assert.equal(totals.prerequisites[0].amount, 1);
  assert.equal(totals.requiredByNode.get(catalystA.id), 1);
  assert.equal(totals.requiredByNode.get(catalystB.id), 1);
});

test('durability tools scale by usable crafts instead of by ingredient consumption', () => {
  const tool = item('root.s.0', 'item|test:hammer', 1, {
    nonConsumed: true,
    retentionMode: 'durability',
    retentionUses: 100,
  });
  const root = item('root', 'item|test:plate', 1, {
    productionPlan: {amount: 250, windowSeconds: 60},
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:plate', 1]]]},
      inputs: [tool],
    },
  });

  const totals = calculateTreeTotals(root);
  assert.equal(totals.requiredByNode.get(tool.id), 3);
  assert.deepEqual(totals.prerequisites, [
    {
      key: 'item|test:hammer',
      amount: 3,
      variants: 1,
      tag: undefined,
    },
  ]);
});

test('expand-once totals virtually traverse every deferred recipe occurrence', () => {
  const ownerOre = item('root.s.0.s.0', 'item|test:ore', 3);
  const owner = item('root.s.0', 'item|test:shared', 1, {
    source: {
      id: 'root.s.0.s',
      kind: 'recipe',
      ref: [4, 2],
      recipe: {out: [[['item|test:shared', 1]]]},
      inputs: [ownerOre],
    },
  });
  const deferred = item('root.s.1', 'item|test:shared', 2, {
    deferredRecipeExpansion: {ref: [4, 2]},
  });
  const root = item('root', 'item|test:result', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      ref: [0, 0],
      recipe: {out: [[['item|test:result', 1]]]},
      inputs: [owner, deferred],
    },
  });

  const totals = calculateTreeTotals(root, false, {
    resolveDeferredRecipeSource: createDeferredRecipeSourceResolver(root, 'inputs'),
  });

  assert.deepEqual(totals.inputs, [
    {
      key: 'item|test:ore',
      amount: 9,
      variants: 1,
      tag: undefined,
    },
  ]);
  assert.equal(totals.requiredByNode.get(ownerOre.id), 3);
  assert.equal(totals.requiredByNode.get(deferred.id), 2);
  assert.equal(totals.requiredByNode.has(`${deferred.id}.v.0`), false);
});

test('byproduct credits reduce consumed inputs and leave residual outputs', () => {
  const root = item('root', 'item|test:machine', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {
        out: [
          [['item|test:machine', 1]],
          [['item|test:dust', 3]],
        ],
      },
      inputs: [item('root.s.0', 'item|test:dust', 5)],
    },
  });

  const withoutCredits = calculateTreeTotals(root, false);
  assert.equal(withoutCredits.inputs[0].amount, 5);
  assert.equal(withoutCredits.byproducts[0].amount, 3);

  const withCredits = calculateTreeTotals(root, true);
  assert.equal(withCredits.inputs[0].amount, 2);
  assert.equal(withCredits.byproductCredits[0].amount, 3);
  assert.deepEqual(withCredits.byproducts, []);
  assert.deepEqual(withCredits.byproductCoverageByNode.get('root.s.0'), {
    nodeId: 'root.s.0',
    key: 'item|test:dust',
    requiredAmount: 5,
    creditedAmount: 3,
    remainingAmount: 2,
    allocations: [{producerSourceId: 'root.s', amount: 3}],
  });
});

test('byproduct coverage marks an ingredient complete and preserves excess output', () => {
  const root = item('root', 'item|test:machine', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {
        out: [
          [['item|test:machine', 1]],
          [['item|test:dust', 3]],
        ],
      },
      inputs: [item('root.s.0', 'item|test:dust', 2)],
    },
  });

  const totals = calculateTreeTotals(root, true);
  assert.deepEqual(totals.inputs, []);
  assert.equal(totals.byproductCredits[0].amount, 2);
  assert.equal(totals.byproducts[0].amount, 1);
  assert.deepEqual(totals.byproductCoverageByNode.get('root.s.0'), {
    nodeId: 'root.s.0',
    key: 'item|test:dust',
    requiredAmount: 2,
    creditedAmount: 2,
    remainingAmount: 0,
    allocations: [{producerSourceId: 'root.s', amount: 2}],
  });
});

test('selected recipe output beyond the requested amount remains as a byproduct', () => {
  const root = item('root', 'item|test:plate', 3, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:plate', 4]]]},
      inputs: [item('root.s.0', 'item|test:ingot', 2)],
    },
  });

  const totals = calculateTreeTotals(root, true);
  assert.deepEqual(totals.byproducts, [
    {
      key: 'item|test:plate',
      amount: 1,
      variants: 1,
      tag: undefined,
    },
  ]);
});

test('selected recipe overproduction can supply another matching input', () => {
  const suppliedPlate = item('root.s.1', 'item|test:plate', 1);
  const root = item('root', 'item|test:machine', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {out: [[['item|test:machine', 1]]]},
      inputs: [
        item('root.s.0', 'item|test:plate', 3, {
          source: {
            id: 'root.s.0.s',
            kind: 'recipe',
            recipe: {out: [[['item|test:plate', 4]]]},
            inputs: [item('root.s.0.s.0', 'item|test:ingot', 2)],
          },
        }),
        suppliedPlate,
      ],
    },
  });

  const totals = calculateTreeTotals(root, true);
  assert.deepEqual(totals.inputs, [
    {
      key: 'item|test:ingot',
      amount: 2,
      variants: 1,
      tag: undefined,
    },
  ]);
  assert.deepEqual(totals.byproducts, []);
  assert.deepEqual(totals.byproductCoverageByNode.get(suppliedPlate.id), {
    nodeId: suppliedPlate.id,
    key: suppliedPlate.key,
    requiredAmount: 1,
    creditedAmount: 1,
    remainingAmount: 0,
    allocations: [{producerSourceId: 'root.s.0.s', amount: 1}],
  });
});

test('a partially credited ingredient only crafts its remaining material balance', () => {
  const dust = item('root.s.0', 'item|test:dust', 5);
  const root = item('root', 'item|test:machine', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {
        out: [
          [['item|test:machine', 1]],
          [['item|test:dust', 3]],
        ],
      },
      inputs: [dust],
    },
  });

  const initialTotals = calculateTreeTotals(root, true);
  const initialCoverage = initialTotals.byproductCoverageByNode.get(dust.id);
  dust.byproductFulfillment = {
    creditedAmount: initialCoverage.creditedAmount,
    allocations: initialCoverage.allocations,
  };
  dust.source = {
    id: 'root.s.0.s',
    kind: 'recipe',
    recipe: {out: [[['item|test:dust', 1]]]},
    inputs: [item('root.s.0.s.0', 'item|test:ore', 2)],
  };

  const expandedTotals = calculateTreeTotals(root, true);
  assert.deepEqual(expandedTotals.inputs, [
    {
      key: 'item|test:ore',
      amount: 4,
      variants: 1,
      tag: undefined,
    },
  ]);
  assert.equal(expandedTotals.byproductCredits[0].amount, 3);
  assert.deepEqual(expandedTotals.byproducts, []);
  assert.equal(expandedTotals.requiredByNode.get(dust.id), 2);
  assert.deepEqual(expandedTotals.byproductCoverageByNode.get(dust.id), {
    nodeId: dust.id,
    key: dust.key,
    requiredAmount: 5,
    creditedAmount: 3,
    remainingAmount: 2,
    allocations: [{producerSourceId: 'root.s', amount: 3}],
  });
});

test('byproduct credits require an exact logical ingredient identity', () => {
  const root = item('root', 'item|test:machine', 1, {
    source: {
      id: 'root.s',
      kind: 'recipe',
      recipe: {
        out: [
          [['item|test:machine', 1]],
          [['item|test:copper_a', 2, 'ore:ingotCopper']],
        ],
      },
      inputs: [
        item('root.s.0', 'item|test:copper_b', 4, {
          tag: 'ore:ingotCopper',
          alternatives: ['item|test:copper_a', 'item|test:copper_b'],
          variantCount: 2,
        }),
      ],
    },
  });

  const totals = calculateTreeTotals(root, true);
  assert.equal(totals.inputs[0].amount, 2);
  assert.equal(totals.inputs[0].tag, 'ore:ingotCopper');
  assert.equal(totals.byproductCredits[0].amount, 2);
});

test('stochastic selected outputs make quantitative tree totals unknown without using expected value', () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...parts) => warnings.push(parts);
  try {
    const root = item('root', 'item|test:chance_output', 4, {
      source: {
        id: 'root.s',
        ref: [7, 11],
        kind: 'recipe',
        recipe: {out: [[['item|test:chance_output', 2, null, 0.5]]]},
        inputs: [item('root.s.0', 'item|test:input', 3)],
      },
    });

    const totals = calculateTreeTotals(root);
    assert.equal(totals.requiredByNode.get('root.s.0'), null);
    assert.equal(totals.inputs[0].amount, null);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /stochastic selected output/);
});

test('stochastic input consumption remains unknown while a duplicate catalyst preserves the minimum reservoir', () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...parts) => warnings.push(parts);
  try {
    const root = item('root', 'item|test:result', 4, {
      source: {
        id: 'root.s',
        ref: [9, 13],
        kind: 'recipe',
        recipe: {out: [[['item|test:result', 1]]]},
        inputs: [
          item('root.s.0', 'item|test:labware', 1, {consumptionProbability: 0.5}),
          item('root.s.1', 'item|test:labware', 1, {nonConsumed: true}),
        ],
      },
    });

    const totals = calculateTreeTotals(root);
    assert.equal(totals.inputs[0].amount, null);
    assert.equal(totals.prerequisites[0].amount, 1);
    assert.equal(totals.requiredByNode.get('root.s.0'), null);
    assert.equal(totals.requiredByNode.get('root.s.1'), 1);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1);
  assert.match(String(warnings[0][0]), /stochastic input/);
});

test('stochastic byproducts remain unknown and cannot be consumed as material credits', () => {
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...parts) => warnings.push(parts);
  try {
    const root = item('root', 'item|test:machine', 1, {
      source: {
        id: 'root.s',
        ref: [8, 12],
        kind: 'recipe',
        recipe: {
          out: [
            [['item|test:machine', 1]],
            [['item|test:dust', 3, null, 0.25]],
          ],
        },
        inputs: [item('root.s.0', 'item|test:dust', 5)],
      },
    });

    const totals = calculateTreeTotals(root, true);
    assert.equal(totals.inputs[0].amount, 5);
    assert.deepEqual(totals.byproductCredits, []);
    assert.equal(totals.byproducts[0].amount, null);
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 2);
  assert.match(String(warnings[0][0]), /Stochastic byproduct credits are disabled/);
  assert.match(String(warnings[1][0]), /material balance is unknown/);
});

test('calculates a 10,000-node dependency chain without recursive call-stack growth', () => {
  const nodeCount = 10_000;
  let root = item(`node-${nodeCount - 1}`, `item|test:node-${nodeCount - 1}`, 1);
  for (let index = nodeCount - 2; index >= 0; index -= 1) {
    const key = `item|test:node-${index}`;
    root = item(`node-${index}`, key, 1, {
      source: {
        id: `node-${index}.source`,
        kind: 'recipe',
        recipe: {out: [[[key, 1]]]},
        inputs: [root],
      },
    });
  }

  const totals = calculateTreeTotals(root);
  assert.equal(totals.requiredByNode.size, nodeCount);
  assert.deepEqual(totals.inputs, [
    {
      key: `item|test:node-${nodeCount - 1}`,
      amount: 1,
      variants: 1,
      tag: undefined,
    },
  ]);
});

test('a collapsed root asks for its materials, not for the item being built', () => {
  const subtree = {
    id: 'root.s',
    kind: 'recipe',
    ref: [0, 0],
    direction: 'inputs',
    recipe: {out: [[['item|stargate', 1]]]},
    inputs: [
      {id: 'root.s.0', key: 'item|iron', amount: 4, ancestors: ['item|stargate']},
      {id: 'root.s.1', key: 'item|gold', amount: 2, ancestors: ['item|stargate']},
    ],
  };

  // Collapsed, with nothing read through: the checklist becomes the goal item itself, which is
  // not something anyone can go and gather.
  const collapsed = {id: 'root', key: 'item|stargate', ancestors: [], collapsedSource: subtree};
  assert.deepEqual(
    calculateTreeTotals(collapsed).inputs.map(total => total.key).sort(),
    ['item|gold', 'item|iron'],
  );

  // Read through the subtree a collapse now keeps, the materials survive folding the tree away.
  const readThrough = {...collapsed, source: collapsed.collapsedSource};
  assert.deepEqual(
    calculateTreeTotals(readThrough).inputs.map(total => total.key).sort(),
    ['item|gold', 'item|iron'],
  );
});

test('the graph reads totals through a collapsed root', () => {
  const source = readFileSync(new URL('./GraphScreen.tsx', import.meta.url), 'utf8');
  assert.match(
    source,
    /calculateTreeTotals\(root, useByproducts/u,
  );
  // Only the root: collapsing an ingredient is still a way to say it will be acquired directly.
  assert.doesNotMatch(source, /rootForTotals/u);
});

test('byproduct credits stay fast when thousands of recipes have something to spare', () => {
  // One spare item from each recipe, and one ingredient after another that could use it.
  const recipe = {in: [], out: [[['item|example:part', 1]], [['item|example:slag', 1]]]};
  const inputs = Array.from({length: 4000}, (_, index) => ({
    id: `root.s.${index}`,
    key: index % 2 === 0 ? 'item|example:part' : 'item|example:slag',
    amount: 1,
    ancestors: ['item|example:root'],
    ...(index % 2 === 0
      ? {source: {id: `root.s.${index}.s`, kind: 'recipe', ref: [0, 1], recipe, direction: 'inputs', inputs: []}}
      : {}),
  }));
  const root = {
    id: 'root',
    key: 'item|example:root',
    amount: 1,
    ancestors: [],
    source: {
      id: 'root.s',
      kind: 'recipe',
      ref: [0, 0],
      recipe: {in: [], out: [[['item|example:root', 1]]]},
      direction: 'inputs',
      inputs,
    },
  };
  const started = performance.now();
  const {byproductCoverageByNode} = calculateTreeTotals(root, true);
  assert.ok(performance.now() - started < 1000);
  assert.equal(byproductCoverageByNode.size, 2000);
  assert.ok([...byproductCoverageByNode.values()].every(({remainingAmount}) => remainingAmount === 0));
});

/** A recipe tree of made-up items, with every recipe open or each of them only once. */
function treeOf(recipes, rootKey, {once = false} = {}) {
  const opened = new Set();
  const grow = (id, key, ingredient, ancestors) => {
    const node = item(id, `item|test:${key}`, ingredient.amount, {...ingredient.options, ancestors});
    const recipe = recipes[key];
    if (!recipe || ancestors.includes(key)) return node;
    if (once && opened.has(key)) {
      node.deferredRecipeExpansion = {ref: [0, key]};
      return node;
    }
    opened.add(key);
    node.source = {
      id: `${id}.s`,
      kind: 'recipe',
      ref: [0, key],
      recipe: recipe.exported,
      inputs: [],
    };
    node.source.inputs = recipe.ingredients.map((child, index) =>
      grow(`${id}.s.${index}`, child.key, child, [...ancestors, key]),
    );
    return node;
  };
  return grow('root', rootKey, {amount: 1}, []);
}

const recipeFor = (key, makes, ingredients) => ({
  exported: {out: [[[`item|test:${key}`, makes]]]},
  ingredients: ingredients.map(([ingredient, amount, options = {}]) => ({
    key: ingredient,
    amount,
    options,
  })),
});

function calculate(root) {
  return calculateTreeTotals(root, false, {
    resolveDeferredRecipeSource: createDeferredRecipeSourceResolver(root, 'inputs'),
  });
}

const amounts = totals => Object.fromEntries(totals.map(({key, amount}) => [key, amount]).sort());

test('opening each recipe once asks for the same as opening it everywhere', () => {
  for (let seed = 1; seed <= 150; seed += 1) {
    let state = seed;
    const random = below => {
      state = (state * 48271) % 2147483647;
      return state % below;
    };
    const count = 4 + random(9);
    const recipes = Array.from({length: count}, (_, key) => {
      const later = Array.from({length: count + 3 - key}, (__, offset) => key + 1 + offset);
      const ingredients = Array.from({length: 1 + random(4)}, () => {
        const kind = random(8);
        const options =
          kind === 0
            ? {nonConsumed: true, retentionMode: 'reusable'}
            : kind === 1
              ? {nonConsumed: true, retentionMode: 'durability', retentionUses: 1 + random(5)}
              : {};
        return [later[random(later.length)], 1 + random(5), options];
      });
      return recipeFor(key, 1 + random(4), ingredients);
    });

    const everywhere = calculate(treeOf(recipes, 0));
    const once = calculate(treeOf(recipes, 0, {once: true}));
    const where = `with seed ${seed}`;
    assert.deepEqual(amounts(once.inputs), amounts(everywhere.inputs), where);
    assert.deepEqual(amounts(once.prerequisites), amounts(everywhere.prerequisites), where);
    assert.deepEqual(amounts(once.byproducts), amounts(everywhere.byproducts), where);
    assert.deepEqual(new Map(once.neededByItem), new Map(everywhere.neededByItem), where);
  }
});

test('recipes that need each other come to an end when each is opened once', () => {
  const root = treeOf(
    {
      engine: recipeFor('engine', 1, [['block', 2], ['ingot', 5]]),
      block: recipeFor('block', 1, [['ingot', 9]]),
      ingot: recipeFor('ingot', 9, [['block', 1]]),
    },
    'engine',
    {once: true},
  );
  // The ingots' recipe is open where they are asked for on their own, and leads to the blocks.
  const [block, ingot] = root.source.inputs;
  const [ingotOfBlock] = block.source.inputs;
  ingot.source = ingotOfBlock.source;
  ingotOfBlock.source = undefined;
  ingotOfBlock.deferredRecipeExpansion = {ref: [0, 'ingot']};
  const [blockOfIngot] = ingot.source.inputs;
  blockOfIngot.cyclic = undefined;
  blockOfIngot.deferredRecipeExpansion = {ref: [0, 'block']};

  const {inputs, neededByItem} = calculate(root);
  assert.equal(inputs.length, 1);
  assert.ok(inputs[0].amount > 0);
  assert.ok(neededByItem.get('item|test:ingot') >= 5);
});

test('a tool is made once, however many recipes use it', () => {
  const tool = {nonConsumed: true, retentionMode: 'reusable'};
  const recipes = {
    machine: recipeFor('machine', 1, [['plate', 4], ['gear', 2], ['hammer', 1, tool]]),
    plate: recipeFor('plate', 1, [['ingot', 1], ['hammer', 1, tool]]),
    gear: recipeFor('gear', 1, [['ingot', 4], ['hammer', 1, tool]]),
    hammer: recipeFor('hammer', 1, [['ingot', 6], ['stick', 2]]),
  };
  for (const once of [false, true]) {
    const {inputs, prerequisites, neededByItem} = calculate(treeOf(recipes, 'machine', {once}));
    assert.deepEqual(amounts(inputs), {'item|test:ingot': 4 + 8 + 6, 'item|test:stick': 2});
    assert.deepEqual(amounts(prerequisites), {'item|test:hammer': 1});
    assert.equal(neededByItem.get('item|test:hammer'), 1);
    assert.equal(neededByItem.get('item|test:plate'), 4);
  }
});

test('a tool counts in the place where it is opened furthest', () => {
  const hammer = (id, inputs) => ({
    ...item(id, 'item|test:hammer', 1, {nonConsumed: true}),
    ...(inputs ? {source: recipe(`${id}.s`, 'item|test:hammer', inputs)} : {}),
  });
  const recipe = (id, makes, inputs) => ({
    id,
    kind: 'recipe',
    ref: ['test', 0],
    recipe: {out: [[[makes, 1]]]},
    inputs,
  });
  const iron = (id, amount, inputs) => ({
    ...item(id, 'item|test:iron', amount),
    ...(inputs ? {source: recipe(`${id}.s`, 'item|test:iron', inputs)} : {}),
  });
  const root = item('root', 'item|test:machine', 1, {
    source: recipe('root.s', 'item|test:machine', [
      hammer('first', [iron('first iron', 5)]),
      hammer('second', [iron('second iron', 5, [item('ore', 'item|test:ore', 2)])]),
      hammer('third'),
    ]),
  });
  const totals = calculateTreeTotals(root);
  assert.deepEqual(
    totals.inputs.map(({key, amount}) => [key, amount]),
    [['item|test:ore', 10]],
  );
  assert.deepEqual(
    ['first iron', 'second iron', 'ore'].map(id => totals.requiredByNode.get(id)),
    [5, 5, 10],
  );
  assert.equal(totals.neededByItem.get('item|test:iron'), 5);
});

test('what byproducts supply is not needed any more', () => {
  const recipes = {
    machine: recipeFor('machine', 1, [['plate', 1], ['slag', 3]]),
    plate: recipeFor('plate', 1, [['ore', 2]]),
  };
  recipes.plate.exported.out.push([['item|test:slag', 2]]);
  const root = treeOf(recipes, 'machine');
  assert.equal(calculateTreeTotals(root, false).neededByItem.get('item|test:slag'), 3);
  assert.equal(calculateTreeTotals(root, true).neededByItem.get('item|test:slag'), 1);
});

test('totals stay fast when recipes are opened once and used all over', () => {
  // Every layer uses the next one twice: opened everywhere this would take 2^60 recipes.
  const layers = 60;
  const recipes = Array.from({length: layers}, (_, layer) =>
    recipeFor(layer, 1, [[layer + 1, 1], [layer + 1, 1]]),
  );
  const root = treeOf(recipes, 0, {once: true});
  const started = performance.now();
  const {inputs} = calculate(root);
  assert.ok(performance.now() - started < 200);
  assert.deepEqual(amounts(inputs), {[`item|test:${layers}`]: 2 ** layers});
});
