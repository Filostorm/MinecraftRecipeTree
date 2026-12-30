import {reportSettingChange} from '../sync/settingsEvents.ts';

interface GraphToggleSetting {
  storageKey: string;
  /** Names the option in the console when it cannot be read or saved. */
  label: string;
  /** What someone who never touched the option gets. */
  initially: boolean;
  /** False for options about this screen rather than about how someone likes their trees. */
  followsAccount: boolean;
}

/** The graph's on/off options. Unique and byproducts read best, so they start on. */
const TOGGLES = {
  compact: {
    storageKey: 'graphCompactMode',
    label: 'Compact graph mode',
    initially: false,
    followsAccount: true,
  },
  radial: {
    storageKey: 'graphRadialLayout',
    label: 'Radial graph layout',
    initially: false,
    followsAccount: true,
  },
  unique: {
    storageKey: 'graphExpandRecipesOnce',
    label: 'Expand-once graph mode',
    initially: true,
    followsAccount: true,
  },
  byproducts: {
    storageKey: 'graphUseByproducts',
    label: 'Byproduct-credit preference',
    initially: true,
    followsAccount: true,
  },
  fastZoom: {
    storageKey: 'graphLowDetail',
    label: 'Low-detail mode',
    initially: false,
    followsAccount: false,
  },
  mapSeen: {
    storageKey: 'graphMapSeen',
    label: 'Whether the map was suggested',
    initially: false,
    followsAccount: false,
  },
  mapBoxes: {
    storageKey: 'graphMapBoxes',
    label: 'Whether the map shows boxes',
    initially: false,
    followsAccount: false,
  },
} satisfies Record<string, GraphToggleSetting>;

export type GraphToggle = keyof typeof TOGGLES;

/** Radial replaced an earlier layout called Packed, and takes over what was chosen for it. */
const PACKED_LAYOUT_KEY = 'graphPackedLayout';

export function graphToggleKey(toggle: GraphToggle): string {
  return TOGGLES[toggle].storageKey;
}

export function loadGraphToggle(toggle: GraphToggle): boolean {
  const {storageKey, label, initially} = TOGGLES[toggle];
  try {
    const storage = globalThis.localStorage;
    let saved = storage?.getItem(storageKey) ?? null;
    if (saved === null && toggle === 'radial') {
      saved = storage?.getItem(PACKED_LAYOUT_KEY) ?? null;
      if (saved !== null) storage.setItem(storageKey, saved);
    }
    return saved === null ? initially : saved !== '0';
  } catch (error) {
    console.error(`${label} could not be loaded from localStorage.`, error);
    return initially;
  }
}

/**
 * Save an option on this device, and report it for sync when it follows the account. A failure is
 * logged rather than raised: the option still applies right now.
 */
export function saveGraphToggle(toggle: GraphToggle, enabled: boolean): void {
  const {storageKey, label, followsAccount} = TOGGLES[toggle];
  try {
    const storage = globalThis.localStorage;
    if (!storage) {
      console.warn(`${label} is using memory only because localStorage is unavailable.`);
      return;
    }
    storage.setItem(storageKey, enabled ? '1' : '0');
    if (followsAccount) reportSettingChange(storageKey);
  } catch (error) {
    console.error(`${label} could not be saved to localStorage.`, error);
  }
}
