/** A loaded value with the memory it occupies while it stays cached. */
export interface SizedValue<T> {
  value: T;
  bytes: number;
}

interface CacheEntry<T> {
  promise: Promise<T>;
  /** Undefined while the load is still running. */
  bytes: number | undefined;
}

/**
 * Remembers recent loads up to a number of entries and bytes, oldest use dropped first.
 *
 * A load in progress is shared by everyone who asks for it and is never dropped: dropping one only
 * makes the next caller download the same file again while the first download is still running.
 */
export class BoundedPromiseCache<T> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private retainedBytes = 0;
  private finishedEntries = 0;

  constructor(maxEntries: number, maxBytes: number) {
    if (!Number.isSafeInteger(maxEntries) || maxEntries < 1) {
      throw new Error('A bounded cache needs a positive entry limit.');
    }
    if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
      throw new Error('A bounded cache needs a positive byte limit.');
    }
    this.maxEntries = maxEntries;
    this.maxBytes = maxBytes;
  }

  getOrLoad(key: string, load: () => Promise<SizedValue<T>>): Promise<T> {
    const cached = this.entries.get(key);
    if (cached) {
      // Map insertion order is the order of last use.
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached.promise;
    }
    const entry: CacheEntry<T> = {
      bytes: undefined,
      promise: load().then(
        ({value, bytes}) => {
          entry.bytes = bytes;
          this.retainedBytes += bytes;
          this.finishedEntries += 1;
          this.dropOldest();
          return value;
        },
        error => {
          // A failure is not remembered, so asking again starts a new load.
          this.entries.delete(key);
          throw error;
        },
      ),
    };
    this.entries.set(key, entry);
    return entry.promise;
  }

  private dropOldest(): void {
    for (const [key, entry] of this.entries) {
      if (this.finishedEntries <= this.maxEntries && this.retainedBytes <= this.maxBytes) return;
      if (entry.bytes === undefined) continue;
      this.entries.delete(key);
      this.retainedBytes -= entry.bytes;
      this.finishedEntries -= 1;
    }
  }
}
