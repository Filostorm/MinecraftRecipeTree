import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {
  MODS, changelogSince, compareVersions, newestPublishedVersion, parseArguments, requireNewVersion, uploadMetadata,
} from './upload-curseforge.mjs';

const NOTES = `# Changelog

## 2026-09-06

### Newest

- Forge HEI/JEI 1.12.2 beta: **1.2.0-beta.10**
- Tenth.

## 2026-09-05

### Shared

- Forge 1.20.1: **1.2.0-beta.7**; NeoForge 1.21.1: **1.2.0-beta.2**.
- Both modern mods.

### Older

- Forge HEI/JEI 1.12.2 beta: **1.2.0-beta.9**
- Ninth.

## 2026-09-04

### Oldest

- Forge HEI/JEI 1.12.2 beta: **1.2.0-beta.8**
- Eighth.
`;

test('publishing must be asked for, for one known Minecraft version', () => {
  assert.equal(parseArguments(['1.20.1']).publish, false);
  assert.equal(parseArguments(['1.20.1', '--publish', '--type', 'beta']).type, 'beta');
  for (const argv of [[], ['1.19.2'], ['constructor'], ['1.20.1', '1.21.1'], ['1.20.1', '--type', 'final'],
    ['1.20.1', '--name'], ['1.20.1', '--force']]) {
    assert.throws(() => parseArguments(argv), undefined, argv.join(' '));
  }
});

test('beta numbers are compared as numbers and precede the final release', () => {
  assert.equal(compareVersions('1.2.0-beta.9', '1.2.0-beta.10'), -1);
  assert.equal(compareVersions('1.2.0', '1.2.0-beta.99'), 1);
  assert.equal(compareVersions('1.2.0-beta.2', '1.2.0-beta.2'), 0);
});

test('the newest published version is found per Minecraft version', () => {
  const files = [
    {fileName: 'recipe-export-mod-1.12.2-1.2.0-beta.109.jar', gameVersions: ['Client', '1.12.2']},
    {fileName: 'recipe-export-mod-1.12.2-1.2.0-beta.120.jar', gameVersions: ['Client', '1.12.2']},
    {fileName: 'jeiexport-1.21.1-neoforge-1.2.0-beta.2.jar', gameVersions: ['1.21.1']},
  ];
  assert.equal(newestPublishedVersion(files, '1.12.2'), '1.2.0-beta.120');
  assert.equal(newestPublishedVersion(files, '1.21.1'), '1.2.0-beta.2');
  assert.equal(newestPublishedVersion(files, '1.20.1'), null);
});

test('notes cover every version since the published one and no other mod', () => {
  const notes = changelogSince(NOTES, '1.12.2', '1.2.0-beta.8', '1.2.0-beta.10');
  assert.equal(notes, '### Newest (1.2.0-beta.10)\n\n- Tenth.\n\n### Older (1.2.0-beta.9)\n\n- Ninth.');
  assert.equal(changelogSince(NOTES, '1.21.1', null, '1.2.0-beta.2'), '### Shared (1.2.0-beta.2)\n\n- Both modern mods.');
  assert.throws(() => changelogSince(NOTES, '1.12.2', '1.2.0-beta.8', '1.2.0-beta.11'), /no Minecraft 1\.12\.2 notes/u);
});

test('a version already uploaded, waiting for review or older is refused', () => {
  const base = {version: '1.2.0-beta.3', filename: 'mod-1.2.0-beta.3.jar', published: '1.2.0-beta.2', publishedFiles: [], ledger: []};
  assert.doesNotThrow(() => requireNewVersion(base));
  assert.throws(() => requireNewVersion({...base, publishedFiles: [{fileName: base.filename}]}), /already on CurseForge/u);
  assert.throws(() => requireNewVersion({...base, ledger: [{filename: base.filename}]}), /already on CurseForge/u);
  assert.throws(() => requireNewVersion({...base, published: '1.2.0-beta.4'}), /not newer/u);
});

test('uploads carry the same tags as the existing CurseForge files', () => {
  assert.deepEqual(uploadMetadata({minecraft: '1.21.1', version: '1.2.0-beta.3', changelog: 'x', type: 'release', name: null, hold: true}), {
    changelog: 'x', changelogType: 'markdown', displayName: '1.21.1 - 1.2.0-beta.3',
    gameVersionNames: ['Client', '1.21.1', 'NeoForge'], releaseType: 'release', isMarkedForManualRelease: true,
  });
});

test('each mod still declares its version where the uploader reads it', () => {
  for (const [minecraft, mod] of Object.entries(MODS)) {
    const source = readFileSync(new URL(`../recipe-export-mod-${minecraft}/${mod.versionFile}`, import.meta.url), 'utf8');
    assert.match(source, mod.versionPattern, minecraft);
  }
});
