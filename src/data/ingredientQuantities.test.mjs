import assert from 'node:assert/strict';
import test from 'node:test';
import {
  formatAmount,
  formatFullQuantity,
  formatIngredientQuantity,
  formatIngredientQuantityPrefix,
  ingredientQuantityUnit,
  normalizeRecipeInputAmount,
  shouldShowIngredientQuantity,
} from './ingredientQuantities.ts';

test('never formats a positive sub-hundredth quantity as zero', () => {
  assert.equal(formatAmount(0), '0');
  assert.equal(formatAmount(0.004), '0.004');
  assert.equal(formatAmount(0.00048828125), '0.000488');
  assert.equal(formatAmount(0.0000004), '<0.000001');
});

test('shortens large amounts, up to those of a tree with thousands of recipes', () => {
  assert.equal(formatAmount(9_999), '9999');
  assert.equal(formatAmount(12_400), '12k');
  assert.equal(formatAmount(1_000_000), '1.0M');
  assert.equal(formatAmount(1_264_000_000), '1.3B');
  assert.equal(formatAmount(2.5e12), '2.5T');
  // Never a thousand of one unit where one of the next would do.
  assert.equal(formatAmount(999_960_000), '1.0B');
  assert.equal(formatAmount(999_940_000), '999.9M');
});

test('formats EMC as a continuous named resource rather than an item stack', () => {
  assert.equal(shouldShowIngredientQuantity('emc|projecte:emc', 1), true);
  assert.equal(formatIngredientQuantity('emc|projecte:emc', 1), '1 EMC');
  assert.equal(formatIngredientQuantityPrefix('emc|projecte:emc', 1), '1');
  assert.equal(formatIngredientQuantity('emc|projecte:emc', 8192), '8192 EMC');
  assert.equal(formatIngredientQuantityPrefix('emc|projecte:emc', 8192), '8192');
  assert.equal(normalizeRecipeInputAmount('emc|projecte:emc', 12.5), 12.5);
  assert.equal(ingredientQuantityUnit('emc|projecte:emc'), 'EMC');
});

test('rounds fractional items upward while preserving bulk precision', () => {
  assert.equal(formatIngredientQuantity('item|test:dust', 0.004), '×1');
  assert.equal(formatIngredientQuantity('item|test:dust', 1.2), '×2');
  assert.equal(formatIngredientQuantity('fluid|test:essence', 0.004), '0.004 mB');
  assert.equal(formatIngredientQuantityPrefix('item|test:dust', 0.004), '1×');
});

test('a whole amount is written out where there is room for it', () => {
  assert.equal(formatFullQuantity('item|test:copper_block', 23_850), '×23,850');
  assert.equal(formatFullQuantity('item|test:copper_block', 2), '×2');
  assert.equal(formatFullQuantity('item|test:copper_block', null), '×?');
  assert.equal(formatFullQuantity('fluid|test:water', 1_000), '1,000 mB');
  assert.equal(formatFullQuantity('emc|projecte:emc', 8192), '8,192 EMC');
  assert.equal(formatFullQuantity('fluid|test:water', 515_160_000), '515.2M mB');
});
