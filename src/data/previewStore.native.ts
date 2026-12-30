import * as Crypto from 'expo-crypto';
import {Directory, File, Paths} from 'expo-file-system';
import {createLimiter} from './requestLimiter';

const directory = () => new Directory(Paths.document, 'minecraft-recipe-tree', 'viewed-previews');
const MAX_BYTES = 96 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

/** A picker or a large tree asks for hundreds of pictures at once. */
const inTurn = createLimiter(6);
/** Where each picture that was asked for since the app started can be had. */
const known = new Map<string, string>();
const pending = new Map<string, Promise<string>>();
/** All that is stored, the oldest first. Read once, as asking about every file takes long. */
let stored: {file: File; size: number}[] | null = null;

export function isStorable(uri: string): boolean {
  if (!uri.startsWith('https://')) return false;
  const url = new URL(uri);
  return url.origin === 'https://minecraftrecipetree.craftsmannsoftware.com'
    && url.pathname.startsWith('/dataset/')
    && /^[a-f0-9]{64}$/.test(url.searchParams.get('dataset') ?? '');
}

/** Where a recipe picture can be had without waiting for it. */
export function knownPreview(uri: string): string | undefined {
  return known.get(uri);
}

/** Stores a recipe picture on the phone, or falls back to the one online. */
export function savePreview(uri: string): Promise<string> {
  const existing = pending.get(uri);
  if (existing) return existing;
  const operation = inTurn(() => store(uri))
    .catch(error => {
      console.error('Recipe preview could not be saved locally; using its online image.', {uri, error});
      return uri;
    })
    .then(local => {
      known.set(uri, local);
      pending.delete(uri);
      return local;
    });
  pending.set(uri, operation);
  return operation;
}

async function store(uri: string): Promise<string> {
  const hash = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, uri);
  const root = directory();
  root.create({intermediates: true, idempotent: true});
  const file = new File(root, `${hash}.image`);
  if (file.exists && file.size > 0 && file.size <= MAX_IMAGE_BYTES) return file.uri;
  // Download into a temporary file so interruption never leaves a ready-looking preview.
  const temporary = new File(root, `${hash}.pending`);
  if (temporary.exists) temporary.delete();
  try {
    await File.downloadFileAsync(uri, temporary);
    if (temporary.size <= 0 || temporary.size > MAX_IMAGE_BYTES) {
      throw new Error('Preview exceeds its download size budget.');
    }
    if (file.exists) file.delete();
    // From here on `temporary` stands for the file in its final place.
    await temporary.move(file);
  } catch (error) {
    if (temporary.exists) temporary.delete();
    throw error;
  }
  makeRoomAfter(file);
  return file.uri;
}

function makeRoomAfter(added: File): void {
  stored ??= directory()
    .list()
    .filter((entry): entry is File => entry instanceof File && /^[a-f0-9]{64}\.image$/.test(entry.name))
    .filter(({uri}) => uri !== added.uri)
    .sort((a, b) => (a.modificationTime ?? 0) - (b.modificationTime ?? 0))
    .map(file => ({file, size: file.size}));
  stored.push({file: added, size: added.size});
  let total = stored.reduce((sum, {size}) => sum + size, 0);
  while (total > MAX_BYTES && stored.length > 1) {
    const {file, size} = stored.shift()!;
    total -= size;
    for (const [uri, local] of known) {
      if (local === file.uri) known.delete(uri);
    }
    if (file.exists) file.delete();
  }
}
