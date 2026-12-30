import {Directory, File, Paths} from 'expo-file-system';
import * as Crypto from 'expo-crypto';
import {datasetSource, type DatasetDescriptor, type DatasetSource} from '../data/datasetCatalog';
import {downloadPack, type DownloadProgress} from './packDownload';
export const PUBLIC_ORIGIN = 'https://minecraftrecipetree.craftsmannsoftware.com';
export interface SavedDownload {descriptor: DatasetDescriptor; downloadedAt: number; bytes: number}
/** Whose library: an account's, or null for packs saved on this phone without signing in. */
export type DownloadOwner = string | null;
function libraryRoot(owner: DownloadOwner): Directory {
  if (owner !== null && !/^[a-f0-9-]{36}$/i.test(owner)) throw new Error('The account for this download is not valid.');
  return new Directory(Paths.document, 'account-packs', owner ?? 'guest');
}
/** Packs saved without signing in stay available to everyone who signs in on this phone. */
function visibleTo(owner: DownloadOwner): DownloadOwner[] {
  return owner === null ? [null] : [owner, null];
}
function packRoot(owner: DownloadOwner, descriptor: DatasetDescriptor): Directory {
  datasetSource(descriptor, PUBLIC_ORIGIN);
  return new Directory(libraryRoot(owner), `${descriptor.publicationId}-${descriptor.previewAssetSetId}`);
}
export function listDownloads(owner: DownloadOwner): SavedDownload[] {
  const byPack = new Map<string, SavedDownload>();
  for (const library of visibleTo(owner)) {
    for (const saved of readLibrary(library)) {
      const key = `${saved.descriptor.publicationId}-${saved.descriptor.previewAssetSetId}`;
      if (!byPack.has(key)) byPack.set(key, saved);
    }
  }
  return [...byPack.values()];
}
function readLibrary(owner: DownloadOwner): SavedDownload[] {
  const root = libraryRoot(owner);
  if (!root.exists) return [];
  return root.list().filter(entry => entry instanceof Directory && !entry.name.startsWith('.')).map(entry => {
    const receipt = new File(entry as Directory, 'ready.json');
    if (!receipt.exists) throw new Error('An incomplete pack was found in the downloaded library.');
    const value = JSON.parse(receipt.textSync()) as SavedDownload;
    datasetSource(value.descriptor, PUBLIC_ORIGIN);
    if (!Number.isSafeInteger(value.bytes) || value.bytes <= 0) throw new Error('A download receipt is invalid.');
    return value;
  });
}
export function savedSource(owner: DownloadOwner, descriptor: DatasetDescriptor): DatasetSource | null {
  const root = visibleTo(owner).map(library => packRoot(library, descriptor))
    .find(candidate => new File(candidate, 'ready.json').exists);
  if (!root) return null;
  return {descriptor, base: new Directory(root, 'exports').uri.replace(/\/$/, ''), previewBase: new Directory(root, 'previews').uri.replace(/\/$/, '')};
}
export function removeDownload(owner: DownloadOwner, descriptor: DatasetDescriptor): void {
  const roots = visibleTo(owner).map(library => packRoot(library, descriptor)).filter(root => root.exists);
  if (roots.length === 0) throw new Error('This download is no longer on the device.');
  for (const root of roots) root.delete();
}
let downloading = false;
export async function saveDownload(owner: DownloadOwner, descriptor: DatasetDescriptor, signal: AbortSignal,
  onProgress: (progress: DownloadProgress) => void): Promise<void> {
  if (downloading) throw new Error('Wait for the current pack download to finish.');
  downloading = true;
  const staging = new Directory(libraryRoot(owner), `.incoming-${descriptor.publicationId}`);
  let downloadedBytes = 0;
  try {
    if (staging.exists) staging.delete();
    staging.create({intermediates: true});
    await downloadPack(descriptor, PUBLIC_ORIGIN, {
      async read(url, maximumBytes, requestSignal) {
        const response = await fetch(url, {signal: requestSignal, redirect: 'error'});
        if (!response.ok) throw new Error(`Download failed (${response.status}): ${new URL(url).pathname}`);
        const length = Number(response.headers.get('X-MRT-Stored-Bytes'));
        if (!Number.isSafeInteger(length) || length <= 0 || length > maximumBytes) throw new Error('The server did not provide a bounded download size.');
        const data = new Uint8Array(await response.arrayBuffer());
        if (data.byteLength !== length) throw new Error('The downloaded file was truncated.');
        return data;
      },
      async write(path, data) {
        const file = new File(staging, ...path.split('/'));
        file.create({intermediates: true, overwrite: true}); file.write(data);
        // Yield between files to keep cancellation and progress responsive.
        await new Promise(resolve => setTimeout(resolve, 0));
      },
      async sha256(data) {
        const hash = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, new Uint8Array(data));
        return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
      },
    }, signal, progress => { downloadedBytes = progress.bytes; onProgress(progress); });
    signal.throwIfAborted();
    new File(staging, 'ready.json').write(JSON.stringify({descriptor, downloadedAt: Date.now(), bytes: downloadedBytes}));
    const destination = packRoot(owner, descriptor);
    if (destination.exists) throw new Error('This exact pack is already downloaded.');
    await staging.move(destination);
  } catch (error) {
    console.error('Pack download did not complete.', {pack: descriptor.slug, error});
    if (staging.exists) staging.delete();
    throw error;
  } finally { downloading = false; }
}
