import {portableTreeBelongsToPack} from '../graph/portableTree.ts';
import {packNameKey} from '../data/packName.ts';

/**
 * The worlds this device syncs with by their code.
 *
 * A world here is one shared set of trees and recipe choices that Minecraft made and gave a code. It
 * covers a whole pack; codes made for a single world by an earlier mod still work. Typing the code gives this device a token of its own, so no
 * account is needed. Signed in, the account remembers the codes: worlds joined here are added to
 * it, and worlds it already knows are joined here.
 *
 * The file has no React or React Native imports so it runs under `node --test`.
 */

export interface WorldInfo {
  id: string;
  /** Lasting code that connects another device to the same world. */
  code: string;
  minecraftVersion: string;
  packName: string;
  /** Set only on an earlier code for a single world; null when it covers the whole pack. */
  worldName: string | null;
}

export interface SyncedWorld extends WorldInfo {
  token: string;
  /** Joined on this device without an account, so it stays after signing out. */
  guest: boolean;
  /** The account that remembers this world, if one does. */
  account: string | null;
}

interface StoredWorlds {
  version: 1;
  /** Most recently joined first. */
  worlds: SyncedWorld[];
  /** Pack -> the world new trees of that pack go to, when there are several. */
  chosen: Record<string, string>;
}

export interface SyncWorldStoreOptions {
  storage: {getItem(key: string): string | null; setItem(key: string, value: string): void} | null;
  deviceName: string;
  /** Sends a request with a world's own token, or with none. */
  worldRequest(token: string | null, path: string, init?: RequestInit): Promise<Response>;
  /** Sends a request as the signed-in account. */
  accountRequest(path: string, init?: RequestInit): Promise<Response>;
  onChange(): void;
}

const STORAGE_KEY = 'syncWorlds:v1';
const MAX_REMEMBERED_AT_ONCE = 3;

export type PackLike = Parameters<typeof portableTreeBelongsToPack>[1];

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function worldInfo(value: unknown): WorldInfo | null {
  if (
    !isRecord(value) ||
    typeof value.id !== 'string' ||
    typeof value.code !== 'string' ||
    typeof value.minecraftVersion !== 'string' ||
    typeof value.packName !== 'string' ||
    (value.worldName !== null && typeof value.worldName !== 'string')
  ) {
    return null;
  }
  return {
    id: value.id,
    code: value.code,
    minecraftVersion: value.minecraftVersion,
    packName: value.packName,
    worldName: value.worldName,
  };
}

function storedWorld(value: unknown): SyncedWorld | null {
  const info = worldInfo(value);
  if (!info || !isRecord(value) || typeof value.token !== 'string') return null;
  return {
    ...info,
    token: value.token,
    guest: value.guest === true,
    account: typeof value.account === 'string' ? value.account : null,
  };
}

function packKey(minecraftVersion: string, name: string): string {
  return `${minecraftVersion}|${packNameKey(name)}`;
}

export function worldFitsPack(world: WorldInfo, pack: PackLike): boolean {
  return portableTreeBelongsToPack({minecraftVersion: world.minecraftVersion, name: world.packName}, pack);
}

export function worldLabel(world: WorldInfo): string {
  return world.worldName ? `${world.packName}, ${world.worldName}` : world.packName;
}

/** Codes are typed from another screen: spaces, dashes and lower case do not matter. */
export function tidyCode(typed: string): string {
  const letters = typed.toUpperCase().replace(/[^A-Z0-9]/gu, '').slice(0, 10);
  // Released mods show XXXX-XXXX; a lasting code is XXXXX-XXXXX.
  const half = letters.length > 8 ? 5 : 4;
  return letters.length > half ? `${letters.slice(0, half)}-${letters.slice(half)}` : letters;
}

export function codeIsComplete(typed: string): boolean {
  const {length} = typed.replace(/[^A-Za-z0-9]/gu, '');
  return length === 8 || length === 10;
}

export class SyncWorldStore {
  private readonly options: SyncWorldStoreOptions;
  private stored: StoredWorlds;
  private reconciling: Promise<void> | null = null;

  constructor(options: SyncWorldStoreOptions) {
    this.options = options;
    this.stored = this.load();
  }

  private load(): StoredWorlds {
    try {
      const raw = this.options.storage?.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (!isRecord(parsed) || parsed.version !== 1 || !Array.isArray(parsed.worlds)) {
          throw new Error('Saved sync worlds do not satisfy the versioned contract.');
        }
        return {
          version: 1,
          worlds: parsed.worlds.map(storedWorld).filter(world => world !== null),
          chosen: isRecord(parsed.chosen) ? (parsed.chosen as Record<string, string>) : {},
        };
      }
    } catch (error) {
      console.error('Saved sync worlds could not be loaded; their codes must be entered again.', error);
    }
    return {version: 1, worlds: [], chosen: {}};
  }

  private save(): void {
    try {
      this.options.storage?.setItem(STORAGE_KEY, JSON.stringify(this.stored));
    } catch (error) {
      console.error('Sync worlds could not be saved on this device.', error);
    }
    this.options.onChange();
  }

  /** The worlds in use for this account, or without one. */
  worlds(userId: string | null): SyncedWorld[] {
    return this.stored.worlds.filter(
      world => world.guest || (userId !== null && world.account === userId),
    );
  }

  /** Where trees of this pack go: the chosen world, else the one joined last. */
  worldForPack(userId: string | null, pack: PackLike): SyncedWorld | null {
    const fitting = this.worlds(userId).filter(world => worldFitsPack(world, pack));
    const chosen = this.stored.chosen[packKey(pack.minecraftVersion, pack.displayName)];
    return fitting.find(world => world.id === chosen) ?? fitting[0] ?? null;
  }

  choose(world: WorldInfo): void {
    this.stored.chosen[packKey(world.minecraftVersion, world.packName)] = world.id;
    this.save();
  }

  async connect(typed: string, userId: string | null): Promise<SyncedWorld> {
    const world = await this.join(typed, userId, {guest: userId === null, account: userId});
    this.choose(world);
    return world;
  }

  private async join(
    code: string,
    userId: string | null,
    owner: Pick<SyncedWorld, 'guest' | 'account'>,
  ): Promise<SyncedWorld> {
    const init: RequestInit = {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({code, deviceName: this.options.deviceName, client: 'viewer'}),
    };
    const path = '/api/sync/worlds/join';
    const body = await readJson(
      userId ? await this.options.accountRequest(path, init) : await this.options.worldRequest(null, path, init),
    );
    const info = worldInfo(body.world);
    if (!info || typeof body.token !== 'string') throw new Error('The code could not be checked.');
    const known = this.stored.worlds.find(world => world.id === info.id);
    const joined: SyncedWorld = {
      ...info,
      token: body.token,
      guest: owner.guest || known?.guest === true,
      account: owner.account ?? known?.account ?? null,
    };
    this.stored.worlds = [joined, ...this.stored.worlds.filter(world => world.id !== info.id)];
    this.save();
    // The token this one replaces is of no more use to anyone.
    if (known) this.release(known);
    return joined;
  }

  private release(world: SyncedWorld): void {
    void this.options
      .worldRequest(world.token, '/api/sync/worlds/current', {method: 'DELETE'})
      .then(response => {
        if (!response.ok && response.status !== 401) throw new Error(`Refused with ${response.status}.`);
      })
      .catch(error => console.warn('A sync world token could not be withdrawn.', error));
  }

  /** Stops syncing here, and on the account's other devices when it remembers the world. */
  async disconnect(worldId: string, userId: string | null): Promise<void> {
    const world = this.stored.worlds.find(candidate => candidate.id === worldId);
    if (!world) return;
    if (userId !== null && world.account === userId) {
      const response = await this.options.accountRequest(`/api/sync/worlds/${worldId}`, {method: 'DELETE'});
      if (response.status !== 404) await readJson(response);
    }
    this.drop(world);
  }

  private drop(world: SyncedWorld): void {
    this.stored.worlds = this.stored.worlds.filter(candidate => candidate.id !== world.id);
    for (const [pack, id] of Object.entries(this.stored.chosen)) {
      if (id === world.id) delete this.stored.chosen[pack];
    }
    this.save();
    this.release(world);
  }

  /** Brings this device and the signed-in account to the same set of worlds. */
  reconcile(userId: string): Promise<void> {
    this.reconciling ??= this.runReconcile(userId).finally(() => {
      this.reconciling = null;
    });
    return this.reconciling;
  }

  private async runReconcile(userId: string): Promise<void> {
    // Joined here before signing in: from now on the account carries them.
    const unknown = this.stored.worlds.filter(world => world.guest && world.account !== userId);
    let listed: WorldInfo[] | null = null;
    for (let start = 0; start < unknown.length; start += MAX_REMEMBERED_AT_ONCE) {
      const batch = unknown.slice(start, start + MAX_REMEMBERED_AT_ONCE);
      listed = await this.accountWorlds('/api/sync/worlds/remember', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({codes: batch.map(world => world.code)}),
      });
    }
    listed ??= await this.accountWorlds('/api/sync/worlds');
    const onAccount = new Map(listed.map(world => [world.id, world]));
    let changed = false;
    for (const world of [...this.stored.worlds]) {
      if (onAccount.has(world.id)) {
        if (world.account === userId) continue;
        world.account = userId;
        changed = true;
      } else if (world.account === userId) {
        // Removed from the account on another device.
        this.drop(world);
      }
    }
    if (changed) this.save();
    for (const info of listed) {
      if (this.stored.worlds.some(world => world.id === info.id)) continue;
      await this.join(info.code, userId, {guest: false, account: userId});
    }
  }

  private async accountWorlds(path: string, init?: RequestInit): Promise<WorldInfo[]> {
    const body = await readJson(await this.options.accountRequest(path, init));
    if (!Array.isArray(body.worlds)) throw new Error('The worlds of this account could not be read.');
    return body.worlds.map(worldInfo).filter(world => world !== null);
  }
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const body = (await response.json().catch(() => null)) as unknown;
  if (!response.ok || !isRecord(body)) {
    throw new Error(
      isRecord(body) && typeof body.error === 'string' ? body.error : 'Recipe Tree could not be reached.',
    );
  }
  return body;
}
