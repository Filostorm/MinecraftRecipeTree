import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const appSource = await readFile(new URL('../../App.tsx', import.meta.url), 'utf8');
const switcherSource = await readFile(
  new URL('../components/DatasetSwitcher.tsx', import.meta.url),
  'utf8',
);
const graphSource = await readFile(new URL('./GraphScreen.tsx', import.meta.url), 'utf8');
const modalSource = await readFile(new URL('./TreeShareModal.tsx', import.meta.url), 'utf8');
const openingSource = await readFile(new URL('./TreeOpeningCard.tsx', import.meta.url), 'utf8');
const dropZoneSource = await readFile(new URL('./PortableTreeDropZone.tsx', import.meta.url), 'utf8');

test('the dedicated import dropdown opens the crafting-tree JSON flow', () => {
  assert.doesNotMatch(appSource, /accessibilityLabel="Import a crafting tree from JSON"/u);
  assert.match(switcherSource, />Import pack<\/Text>/u);
  assert.match(switcherSource, />Import crafting tree<\/Text>/u);
  assert.match(switcherSource, /accessibilityLabel=\{showImportMenu \? 'Close import menu' : 'Open import menu'\}/u);
  assert.match(switcherSource, /onImportTree\?\.\(\)/u);
  assert.doesNotMatch(appSource, /Drop or paste Recipe Tree JSON/u);
  assert.match(appSource, /setShowRecipeImport\(true\)/u);
  assert.match(appSource, /<TreeShareModal\s+visible=\{showRecipeImport\}/u);
  assert.doesNotMatch(graphSource, /recipeImportRequestId/u);
  assert.match(graphSource, /onClose=\{closeTreeShare\}/u);
  assert.match(modalSource, /mode === 'import' \? 'Import crafting tree'/u);
});

test('crafting-tree import supports file drops and pasted JSON without a clipboard prompt', () => {
  assert.match(dropZoneSource, /onDrop=/u);
  assert.match(dropZoneSource, /file\.text\(\)/u);
  assert.match(modalSource, /multiline/u);
  assert.doesNotMatch(appSource, /clipboard\.readText\(\)/u);
  assert.doesNotMatch(modalSource, /clipboard\.readText\(\)/u);
  assert.doesNotMatch(modalSource, /Copied a crafting tree/u);
  assert.doesNotMatch(modalSource, />Check clipboard<\/Text>/u);
});

test('a tree and the tab made for it arrive together, and nothing is saved before it is shown', () => {
  // The screen looks for its tree once, when it first appears, so it has to be there by then.
  assert.match(
    appSource,
    /const treeId = ui\.restoreGraph\(share\.rootKey, share\.direction\);\s*setTreeToShow\(\{treeId, tree: share\}\)/u,
  );
  assert.match(appSource, /setShowRecipeImport\(false\);\s*setTab\('graph'\)/u);
  assert.match(
    appSource,
    /treeToShow=\{treeToShow\?\.treeId === tree\.id \? treeToShow\.tree : null\}/u,
  );
  assert.match(appSource, /key=\{`\$\{tree\.id\}-\$\{tree\.requestId\}`\}/u);
  // Until then the tree is only its root, which would overwrite the saved one.
  const saves = [...graphSource.matchAll(/persistGraphSession\(/gu)];
  const syncs = [...graphSource.matchAll(/noteLocalTree\(/gu)];
  assert.ok(saves.length > 0 && syncs.length > 0);
  for (const {index} of [...saves, ...syncs]) {
    const effectStart = graphSource.lastIndexOf('useEffect(() => {', index);
    assert.match(graphSource.slice(effectStart, index), /\bopening\) (?:return;|\{[^}]*return;)/u);
  }
});

test('a tree with parts missing is never opened without asking', () => {
  assert.match(openingSource, /unreachableCount > 0/u);
  assert.match(openingSource, /'Open without them'/u);
  assert.match(openingSource, />Try again</u);
});
