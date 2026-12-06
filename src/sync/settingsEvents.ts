/**
 * Notifications between the settings that follow an account and account sync. Kept free of
 * imports so any settings module can report a change without an import cycle.
 */
type Listener = (keys: readonly string[]) => void;
const changedListeners = new Set<Listener>();
const appliedListeners = new Set<Listener>();

/** A setting changed on this device; account sync picks it up shortly. */
export function reportSettingChange(key: string): void {
  for (const listener of changedListeners) listener([key]);
}

export function onSettingChanged(listener: Listener): () => void {
  changedListeners.add(listener);
  return () => changedListeners.delete(listener);
}

/** Settings arrived from the account and are already written to device storage. */
export function announceSettingsApplied(keys: readonly string[]): void {
  if (keys.length === 0) return;
  for (const listener of appliedListeners) listener(keys);
}

export function onSettingsApplied(listener: Listener): () => void {
  appliedListeners.add(listener);
  return () => appliedListeners.delete(listener);
}
