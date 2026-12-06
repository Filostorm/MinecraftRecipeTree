import {parseCollapsedRecipeCategories} from '../data/recipeCategoryPreferences.ts';
import {parseHiddenRecipeStages} from '../data/recipeStagePreferences.ts';
import type {SettingsAdapter} from './recordSyncEngine.ts';

/**
 * The viewer settings that follow an account between devices, by their device-storage names.
 *
 * Only choices about how the viewer looks and builds trees are listed. Zoom levels, the open tab,
 * viewport position, low-detail drawing (a per-device performance choice), onboarding state,
 * caches, credentials and anything naming a device path stay on the device.
 */
const BOOLEAN_SETTINGS = [
  'graphCompactMode',
  'graphRadialLayout',
  'graphUseByproducts',
  'graphExpandRecipesOnce',
] as const;
export const THEME_SETTING = 'minecraft-recipe-tree-theme';
export const FONT_SETTING = 'minecraft-recipe-tree-font';
export const COLLAPSED_CATEGORIES_SETTING = 'collapsedRecipeCategories:v1';
export const HIDDEN_STAGES_SETTING_PREFIX = 'hiddenRecipeStages:v1:';
const HIDDEN_STAGES_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;

function validValue(key: string, value: string): boolean {
  if ((BOOLEAN_SETTINGS as readonly string[]).includes(key)) return value === '0' || value === '1';
  if (key === THEME_SETTING) return value === 'dark' || value === 'light' || value === 'minecraft';
  if (key === FONT_SETTING) return value === 'minecraft' || value === 'default';
  try {
    if (key === COLLAPSED_CATEGORIES_SETTING) {
      parseCollapsedRecipeCategories(value);
      return true;
    }
    if (key.startsWith(HIDDEN_STAGES_SETTING_PREFIX)) {
      parseHiddenRecipeStages(value);
      return true;
    }
  } catch {
    return false;
  }
  return false;
}

export function isSyncedSetting(key: string): boolean {
  if ((BOOLEAN_SETTINGS as readonly string[]).includes(key)) return true;
  if (key === THEME_SETTING || key === FONT_SETTING || key === COLLAPSED_CATEGORIES_SETTING) {
    return true;
  }
  if (!key.startsWith(HIDDEN_STAGES_SETTING_PREFIX)) return false;
  const slug = key.slice(HIDDEN_STAGES_SETTING_PREFIX.length);
  return slug.length <= 80 && HIDDEN_STAGES_SLUG.test(slug);
}

interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
  readonly length?: number;
  key?(index: number): string | null;
}

export function settingsAdapter(storage: SettingsStorage): SettingsAdapter {
  return {
    storedKeys() {
      const names: string[] = [];
      if (typeof storage.length === 'number' && typeof storage.key === 'function') {
        for (let index = 0; index < storage.length; index += 1) {
          const name = storage.key(index);
          if (name !== null && isSyncedSetting(name)) names.push(name);
        }
        return names;
      }
      // Without enumeration, the fixed names are still found; per-pack settings are found when
      // they change here (see `reportSettingChange`) or arrive from the account.
      for (const name of [...BOOLEAN_SETTINGS, THEME_SETTING, FONT_SETTING, COLLAPSED_CATEGORIES_SETTING]) {
        if (storage.getItem(name) !== null) names.push(name);
      }
      return names;
    },
    allows: isSyncedSetting,
    read(key) {
      const value = storage.getItem(key);
      return value !== null && validValue(key, value) ? value : null;
    },
    write(key, value) {
      if (!isSyncedSetting(key)) return false;
      if (value === null) {
        if (!storage.removeItem) return false;
        storage.removeItem(key);
        return true;
      }
      if (!validValue(key, value)) {
        console.warn('A synced setting was ignored because this device cannot use its value.', {key});
        return false;
      }
      storage.setItem(key, value);
      return true;
    },
  };
}

export {
  announceSettingsApplied,
  onSettingChanged,
  onSettingsApplied,
  reportSettingChange,
} from './settingsEvents.ts';
