import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createHash} from 'node:crypto';
import vm from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import {createLimiter} from './requestLimiter.ts';

function nativeRuntime(relativePath, {storage, failWrite = () => false, download, modules = {}} = {}) {
  const files = new Map();
  const logs = [];
  const uri = parts => parts.map(part => typeof part === 'string' ? part : part.uri).join('/');
  class Directory {
    constructor(...parts) { this.uri = uri(parts); }
    get exists() { return [...files.keys()].some(key => key.startsWith(`${this.uri}/`)); }
    create() {}
    list() { return [...files.keys()].filter(key => key.startsWith(`${this.uri}/`)).map(key => new File(key)); }
  }
  class File {
    constructor(...parts) { this.uri = uri(parts); this.name = this.uri.split('/').at(-1); }
    get exists() { return files.has(this.uri); }
    create() { if (!this.exists) files.set(this.uri, ''); }
    write(text) { if (failWrite(this.uri)) throw new Error('disk failure'); files.set(this.uri, text); }
    textSync() { return files.get(this.uri); }
    async text() { await new Promise(resolve => setTimeout(resolve, 1)); return this.textSync(); }
    delete() { files.delete(this.uri); }
    get size() { return files.get(this.uri)?.length ?? 0; }
    get modificationTime() { return [...files.keys()].indexOf(this.uri); }
    // As in the real one, the file is only in its new place once the promise has resolved.
    async move(destination) {
      await new Promise(resolve => setTimeout(resolve, 1));
      if (!this.exists) throw new Error('There is no such file.');
      files.set(destination.uri, files.get(this.uri));
      files.delete(this.uri);
      this.uri = destination.uri;
    }
    static async downloadFileAsync(address, destination) {
      await new Promise(resolve => setTimeout(resolve, 1));
      files.set(destination.uri, download(address));
    }
  }
  const exports = {};
  const context = {exports, TextEncoder, Uint8Array, Date, URL, setTimeout, localStorage: storage,
    console: {error: (...args) => logs.push(args), warn: (...args) => logs.push(args), info: (...args) => logs.push(args)},
    require(name) {
      if (name === 'expo-file-system') return {Directory, File, Paths: {document: 'document', cache: 'cache'}};
      if (name === 'expo-crypto') return {CryptoDigestAlgorithm: {SHA256: 'sha256'}, digest: async (_, bytes) => createHash('sha256').update(bytes).digest(), digestStringAsync: async (_, text) => createHash('sha256').update(text).digest('hex')};
      if (name in modules) return modules[name];
      throw new Error(`Unexpected module ${name}`);
    },
  };
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8');
  const {outputText} = ts.transpileModule(source, {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022}});
  vm.runInNewContext(outputText, context);
  return {api: exports, files, logs};
}

test('legacy migration retains the original after a failed write and retries without overwriting newer keys', () => {
  const entries = new Map([['newer', 'current']]);
  let fail = true;
  const runtime = nativeRuntime('../ui/nativeLocalStorage.native.ts', {storage: {
    getItem: key => entries.get(key) ?? null,
    setItem: (key, value) => { if (key === 'second' && fail) throw new Error('full'); entries.set(key, value); },
  }});
  const original = 'document/minecraft-recipe-tree/local-storage.json';
  runtime.files.set(original, JSON.stringify({first: 'one', second: 'two', newer: 'old'}));
  runtime.api.migrateLegacyNativeLocalStorage();
  assert.equal(runtime.files.has(original), true);
  assert.ok(runtime.logs.length > 0);
  fail = false;
  runtime.api.migrateLegacyNativeLocalStorage();
  assert.equal(runtime.files.has(original), false);
  assert.equal(entries.get('newer'), 'current');
  assert.equal(entries.get('second'), 'two');
});

test('unreadable legacy storage is preserved rather than deleted', () => {
  const runtime = nativeRuntime('../ui/nativeLocalStorage.native.ts', {storage: {getItem: () => null}});
  const original = 'document/minecraft-recipe-tree/local-storage.json';
  runtime.files.set(original, '{broken');
  runtime.api.migrateLegacyNativeLocalStorage();
  assert.equal(runtime.files.get(original), '{broken');
});

test('concurrent document writes retain every index entry and remain readable', async () => {
  const {api, files} = nativeRuntime('./publishedDatasetCache.native.ts');
  await Promise.all(Array.from({length: 30}, (_, index) => api.writeCachedPublishedDocument(`https://test/${index}`, `document-${index}`)));
  const index = JSON.parse(files.get('document/minecraft-recipe-tree/published-dataset-cache/index.json'));
  assert.equal(Object.keys(index.entries).length, 30);
  assert.equal(files.size, 31);
  for (let n = 0; n < 30; n++) assert.equal((await api.readCachedPublishedDocument(`https://test/${n}`)).text, `document-${n}`);
});

test('failed index commits do not poison the queue or leave permanent untracked documents', async () => {
  let fail = true;
  const {api, files, logs} = nativeRuntime('./publishedDatasetCache.native.ts', {failWrite: path => fail && path.endsWith('index.json')});
  await api.writeCachedPublishedDocument('https://test/fail', 'lost');
  fail = false;
  await api.writeCachedPublishedDocument('https://test/good', 'saved');
  assert.equal(files.size, 2);
  assert.equal((await api.readCachedPublishedDocument('https://test/good')).text, 'saved');
  assert.ok(logs.length > 0);
});

const previewAddress = name =>
  `https://minecraftrecipetree.craftsmannsoftware.com/dataset/preview-sets/a/${name}.webp?dataset=${'a'.repeat(64)}`;
const previewStore = download =>
  nativeRuntime('./previewStore.native.ts', {download, modules: {'./requestLimiter': {createLimiter}}});

test('a recipe picture is on the phone once it is said to be, and is downloaded only once', async () => {
  let downloads = 0;
  const {api, files, logs} = previewStore(() => { downloads += 1; return 'picture'; });
  const address = previewAddress('one');
  assert.equal(api.knownPreview(address), undefined);
  const [first, second] = await Promise.all([api.savePreview(address), api.savePreview(address)]);
  assert.equal(first, second);
  assert.equal(files.get(first), 'picture');
  assert.equal(api.knownPreview(address), first);
  await api.savePreview(address);
  assert.equal(downloads, 1);
  assert.deepEqual([...files.keys()].filter(name => name.endsWith('.pending')), []);
  assert.deepEqual(logs, []);
});

test('a recipe picture that cannot be stored is shown from the web, and leaves nothing behind', async () => {
  const {api, files, logs} = previewStore(() => { throw new Error('offline'); });
  const address = previewAddress('one');
  assert.equal(await api.savePreview(address), address);
  assert.equal(files.size, 0);
  assert.equal(logs.length, 1);
});

test('the oldest recipe pictures make way for new ones', async () => {
  const large = 'x'.repeat(7 * 1024 * 1024);
  const {api, files} = previewStore(() => large);
  const saved = [];
  for (let index = 0; index < 15; index += 1) saved.push(await api.savePreview(previewAddress(index)));
  assert.equal(files.has(saved[0]), false);
  assert.equal(api.knownPreview(previewAddress(0)), undefined);
  assert.equal(files.has(saved.at(-1)), true);
  assert.equal(files.size, 13);
});

test('whoever moves a file on the phone waits until it is there', () => {
  for (const path of ['./localPackStorage.native.ts', './previewStore.native.ts', '../native/packLibrary.native.ts']) {
    const source = readFileSync(new URL(path, import.meta.url), 'utf8');
    for (const [line] of source.matchAll(/^.*\.(?:move|copy)\(.*$/gmu)) assert.match(line, /await /u, `${path}: ${line}`);
  }
});
