import assert from 'node:assert/strict';
import {readFileSync, readdirSync} from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

// The three Minecraft versions take their wording from one file. A mistyped name would only show
// up in the game, so every use is checked against that file here.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const wordingFile = 'recipe-export-mod-shared/src/main/resources/com/recipetree/text/recipe-tree-text.properties';
const mods = ['shared', '1.12.2', '1.20.1', '1.21.1'];

const texts = new Map();
const repeated = [];
for (const line of readFileSync(path.join(root, wordingFile), 'utf8').split('\n')) {
  if (!line.trim() || line.startsWith('#')) continue;
  const at = line.indexOf('=');
  const key = line.slice(0, at);
  if (texts.has(key)) repeated.push(key);
  texts.set(key, line.slice(at + 1));
}
const sections = new Set([...texts.keys()].map((key) => key.split('.')[0]));

function javaFiles(directory) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) return javaFiles(file);
    return entry.name.endsWith('.java') ? [file] : [];
  });
}

/** The arguments of the call whose opening bracket is at `open`. */
function callArguments(source, open) {
  const found = [];
  let depth = 0;
  let start = open + 1;
  for (let at = open; at < source.length; at++) {
    const letter = source[at];
    if (letter === '"' || letter === "'") {
      for (at++; source[at] !== letter; at++) if (source[at] === '\\') at++;
    } else if (letter === '(' || letter === '{' || letter === '[') {
      depth++;
    } else if (letter === ')' || letter === '}' || letter === ']') {
      if (--depth === 0) return [...found, source.slice(start, at)];
    } else if (letter === ',' && depth === 1) {
      found.push(source.slice(start, at));
      start = at + 1;
    }
  }
  return found;
}

function keysIn(code) {
  return [...code.matchAll(/"([a-z]+)\.([a-z0-9_]+(?:\.[a-z0-9_]+)*)"/g)]
    .filter(([, section]) => sections.has(section))
    .map(([, section, name]) => `${section}.${name}`);
}

const forms = (key) => [key, `${key}.one`, `${key}.many`].filter((name) => texts.has(name));

const uses = mods.flatMap((mod) =>
  javaFiles(path.join(root, `recipe-export-mod-${mod}/src/main/java`)).map((file) => ({
    file: path.relative(root, file),
    source: readFileSync(file, 'utf8'),
  })),
);

test('no wording is listed twice or left empty', () => {
  assert.deepEqual(repeated, []);
  assert.deepEqual([...texts].filter(([, words]) => !words.trim()).map(([key]) => key), []);
});

test('every wording the mods ask for exists, with the values it needs', () => {
  const problems = [];
  let calls = 0;
  for (const {file, source} of uses) {
    for (const call of source.matchAll(/(?<![\w.])(?:RecipeTreeText\.)?(text|counted)\(/g)) {
      const [first, ...rest] = callArguments(source, call.index + call[0].length - 1);
      const keys = keysIn(first ?? '');
      if (!keys.length) continue;
      calls++;
      const isCounted = call[1] === 'counted';
      const pairs = isCounted ? rest.slice(1) : rest;
      const given = new Set(isCounted ? ['n'] : []);
      for (let index = 0; index < pairs.length; index += 2) given.add(pairs[index].trim().replace(/^"|"$/g, ''));
      for (const key of keys) {
        const names = isCounted ? [`${key}.one`, `${key}.many`] : [key];
        for (const name of names) {
          if (!texts.has(name)) {
            problems.push(`${file}: ${name} is not in the wording file`);
            continue;
          }
          for (const [, value] of texts.get(name).matchAll(/\{(\w+)\}/g)) {
            if (!given.has(value)) problems.push(`${file}: ${name} needs {${value}}`);
          }
        }
      }
    }
  }
  assert.deepEqual(problems, []);
  assert.ok(calls > 300, `only ${calls} uses found: the search no longer matches the code`);
});

test('the wording file has nothing the mods never show', () => {
  const used = new Set(uses.flatMap(({source}) => keysIn(source).flatMap(forms)));
  assert.deepEqual([...texts.keys()].filter((key) => !used.has(key)), []);
});
