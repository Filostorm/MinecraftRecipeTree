import {execFileSync, spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {existsSync, readFileSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

/**
 * Builds one Minecraft mod and uploads it to its CurseForge project.
 *
 * Without --publish nothing leaves this computer except read-only checks. The API token comes from
 * CURSEFORGE_API_TOKEN or the macOS keychain, never from an argument, and is never printed.
 */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PROJECT_ID = 1641203;
const PROJECT_URL = 'https://www.curseforge.com/minecraft/mc-mods/recipe-tree-viewer';
const UPLOAD_URL = `https://minecraft.curseforge.com/api/projects/${PROJECT_ID}/upload-file`;
const FILES_URL = `https://www.curseforge.com/api/v1/mods/${PROJECT_ID}/files`;
const SYNC_URL = 'https://minecraftrecipetree.craftsmannsoftware.com/api/sync/records';
const CHANGELOG = 'docs/exporter-changelog.md';
/** Uploads CurseForge has not approved yet are missing from its public list, so they are kept here. */
const LEDGER = 'docs/curseforge-uploads.json';
export const KEYCHAIN_SERVICE = 'mrt-curseforge-upload';

export const MODS = Object.freeze({
  '1.12.2': {
    loader: 'Forge',
    jdk: '/opt/homebrew/opt/openjdk@25',
    versionFile: 'build.gradle.kts',
    versionPattern: /^version = "([^"]+)"$/mu,
    jar: version => `recipe-export-mod-1.12.2-${version}.jar`,
  },
  '1.20.1': {
    loader: 'Forge',
    jdk: '/opt/homebrew/opt/openjdk@17',
    versionFile: 'gradle.properties',
    versionPattern: /^mod_version=(\S+)$/mu,
    jar: version => `jeiexport-${version}.jar`,
  },
  '1.21.1': {
    loader: 'NeoForge',
    jdk: '/opt/homebrew/opt/openjdk@21',
    versionFile: 'gradle.properties',
    versionPattern: /^mod_version=(\S+)$/mu,
    jar: version => `jeiexport-1.21.1-neoforge-${version}.jar`,
  },
});

export function parseArguments(argv) {
  const options = {minecraft: null, publish: false, hold: false, type: 'release', name: null};
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--publish') options.publish = true;
    else if (argument === '--hold') options.hold = true;
    else if (argument === '--type' || argument === '--name') {
      const value = argv[(index += 1)];
      if (!value || value.startsWith('--')) throw new Error(`${argument} needs a value.`);
      options[argument.slice(2)] = value;
    } else if (!argument.startsWith('--') && options.minecraft === null) options.minecraft = argument;
    else throw new Error(`Unexpected argument: ${argument}`);
  }
  if (!Object.hasOwn(MODS, options.minecraft ?? '')) {
    throw new Error(`Name one Minecraft version: ${Object.keys(MODS).join(', ')}.`);
  }
  if (!['alpha', 'beta', 'release'].includes(options.type)) {
    throw new Error('--type must be alpha, beta or release.');
  }
  return options;
}

/** Orders versions such as 1.2.0-beta.9 < 1.2.0-beta.10 < 1.2.0. */
export function compareVersions(left, right) {
  const parts = version => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/u.exec(version);
    if (!match) throw new Error(`Unsupported mod version: ${version}`);
    return [+match[1], +match[2], +match[3], match[4] === undefined ? Infinity : +match[4]];
  };
  const [a, b] = [parts(left), parts(right)];
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] < b[index] ? -1 : 1;
  }
  return 0;
}

export function newestPublishedVersion(files, minecraft) {
  const versions = files
    .filter(file => file.gameVersions.includes(minecraft))
    .map(file => /(\d+\.\d+\.\d+(?:-beta\.\d+)?)\.jar$/u.exec(file.fileName)?.[1])
    .filter(Boolean);
  return versions.sort(compareVersions).at(-1) ?? null;
}

/** Notes for every version after the published one, newest first, as CurseForge markdown. */
export function changelogSince(markdown, minecraft, published, current) {
  const entries = [];
  for (const section of markdown.split(/^### /mu).slice(1)) {
    const [title, ...rest] = section.replace(/^## [\s\S]*$/mu, '').split('\n');
    const versions = [...section.matchAll(/(\d+\.\d+\.\d+)[^*\n;]*\*\*([^*]+)\*\*/gu)];
    const version = versions.find(match => match[1] === minecraft)?.[2];
    if (!version || compareVersions(version, current) > 0) continue;
    if (published && compareVersions(version, published) <= 0) continue;
    const body = rest.filter(line => !/^- .*\d+\.\d+\.\d+[^*]*\*\*[^*]+\*\*/u.test(line)).join('\n').trim();
    entries.push({version, text: `### ${title.trim()} (${version})\n\n${body}`});
  }
  if (!entries.some(entry => entry.version === current)) {
    throw new Error(`${CHANGELOG} has no Minecraft ${minecraft} notes for ${current}. Add them first.`);
  }
  return entries.map(entry => entry.text).join('\n\n');
}

export function uploadMetadata({minecraft, version, changelog, type, name, hold}) {
  return {
    changelog,
    changelogType: 'markdown',
    displayName: name ?? `${minecraft} - ${version}`,
    gameVersionNames: ['Client', minecraft, MODS[minecraft].loader],
    releaseType: type,
    ...(hold ? {isMarkedForManualRelease: true} : {}),
  };
}

export function requireNewVersion({version, filename, published, publishedFiles, ledger}) {
  const known = [...publishedFiles.map(file => file.fileName), ...ledger.map(entry => entry.filename)];
  if (known.includes(filename)) {
    throw new Error(`${filename} is already on CurseForge. Raise the mod version before uploading.`);
  }
  if (published && compareVersions(version, published) <= 0) {
    throw new Error(`${version} is not newer than the published ${published}. Raise the mod version.`);
  }
}

async function fetchPublishedFiles() {
  const response = await fetch(`${FILES_URL}?pageSize=50&pageIndex=0&sort=dateCreated&sortDescending=true`, {
    headers: {Accept: 'application/json', 'User-Agent': 'Mozilla/5.0'},
    signal: AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw new Error(`CurseForge's file list returned HTTP ${response.status}.`);
  const {data} = await response.json();
  if (!Array.isArray(data)) throw new Error("CurseForge's file list has an unexpected shape.");
  return data;
}

function readToken() {
  if (process.env.CURSEFORGE_API_TOKEN) return process.env.CURSEFORGE_API_TOKEN.trim();
  const found = spawnSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-w'], {encoding: 'utf8'});
  const token = found.status === 0 ? found.stdout.trim() : '';
  if (!token) {
    throw new Error(
      'No CurseForge API token is saved. See "Uploading the mods to CurseForge" in docs/curseforge-uploads.md.',
    );
  }
  return token;
}

async function main(argv) {
  const options = parseArguments(argv);
  const {minecraft} = options;
  const mod = MODS[minecraft];
  const directory = join(ROOT, `recipe-export-mod-${minecraft}`);
  const version = mod.versionPattern.exec(readFileSync(join(directory, mod.versionFile), 'utf8'))?.[1];
  if (!version) throw new Error(`No mod version was found in ${mod.versionFile}.`);
  const filename = mod.jar(version);

  // Cheap checks first, so a forgotten version bump does not cost a build.
  const publishedFiles = await fetchPublishedFiles();
  const published = newestPublishedVersion(publishedFiles, minecraft);
  const ledgerPath = join(ROOT, LEDGER);
  const ledger = existsSync(ledgerPath) ? JSON.parse(readFileSync(ledgerPath, 'utf8')) : [];
  requireNewVersion({version, filename, published, publishedFiles, ledger});
  const changelog = changelogSince(readFileSync(join(ROOT, CHANGELOG), 'utf8'), minecraft, published, version);
  const dirty = execFileSync('git', ['status', '--porcelain', '--', directory, CHANGELOG], {cwd: ROOT, encoding: 'utf8'});
  if (dirty && options.publish) throw new Error(`Commit these changes before uploading:\n${dirty}`);
  const token = options.publish ? readToken() : null;

  console.log(`Building and testing the ${minecraft} mod ${version}...`);
  const {CURSEFORGE_API_TOKEN: _token, ...environment} = process.env;
  const build = spawnSync('./gradlew', ['build', '--console=plain', '--quiet'], {
    cwd: directory,
    env: {...environment, JAVA_HOME: mod.jdk},
    stdio: 'inherit',
  });
  if (build.status !== 0) throw new Error('The build or its tests failed; nothing was uploaded.');
  const jarPath = join(directory, 'build/libs', filename);
  const bytes = readFileSync(jarPath);
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  const metadata = uploadMetadata({...options, version, changelog});

  console.log(`\n${PROJECT_URL}\nPublished now: ${published ?? 'nothing for this version'}`);
  console.log(`File: ${filename} (${bytes.length} bytes, sha256 ${sha256})`);
  console.log(`Title: ${metadata.displayName}\nType: ${metadata.releaseType}${options.hold ? ', held for manual release' : ''}`);
  console.log(`Tags: ${metadata.gameVersionNames.join(', ')}\n\n${changelog}\n`);
  if (dirty) console.warn('WARNING: the mod or its changelog has uncommitted changes; --publish will refuse.');
  if (execFileSync('unzip', ['-l', jarPath], {encoding: 'utf8'}).includes('/RecipeTreeSync.class')) {
    // A live sync service answers an unsigned request with 401; a site without it answers 404.
    const status = await fetch(SYNC_URL, {signal: AbortSignal.timeout(20_000)}).then(response => response.status, () => 0);
    if (status !== 401) {
      console.warn(`WARNING: this mod has account sync, but the production site does not serve it (HTTP ${status}).`);
    }
  }
  if (!options.publish) {
    console.log('Preview only; nothing was uploaded. Add --publish to upload.');
    return;
  }

  const form = new FormData();
  form.set('metadata', JSON.stringify(metadata));
  form.set('file', new Blob([bytes], {type: 'application/java-archive'}), basename(jarPath));
  // Not retried: a request that timed out may still have created the file.
  const response = await fetch(UPLOAD_URL, {
    method: 'POST',
    headers: {'X-Api-Token': token},
    body: form,
    redirect: 'error',
    signal: AbortSignal.timeout(180_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`CurseForge refused the upload (HTTP ${response.status}): ${text.slice(0, 500)}`);
  const {id} = JSON.parse(text);
  ledger.push({id, minecraft, version, filename, sha256, uploadedAt: new Date().toISOString()});
  writeFileSync(ledgerPath, `${JSON.stringify(ledger, null, 2)}\n`);
  console.log(`Uploaded as file ${id}. CurseForge lists it after its review: ${PROJECT_URL}/files/${id}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).catch(error => {
    console.error(`[curseforge] ${error.message}`);
    process.exitCode = 1;
  });
}
