import type {ShardedJsonDescriptor, ShardedJsonPart} from '../types.ts';
import {MAX_NETWORK_DOCUMENT_BYTES} from './runtimeDocumentLimits.ts';

export const SHARDED_JSON_FORMAT = 'mrt-sharded-json-v1';
export const MAX_SHARD_BYTES = MAX_NETWORK_DOCUMENT_BYTES;
const MAX_SHARD_PARTS = 10_000;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function isNonnegativeSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0;
}

export function isPositiveSafeInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}

export function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const sortedExpected = [...expected].sort();
  return (
    actual.length === sortedExpected.length &&
    actual.every((key, index) => key === sortedExpected[index])
  );
}

export function isSafeShardPath(value: unknown): value is string {
  if (typeof value !== 'string' || !value.endsWith('.json') || value.startsWith('/')) {
    return false;
  }
  if (value.includes('\\') || value.includes('?') || value.includes('#')) return false;
  const segments = value.split('/');
  return (
    segments.every(
      segment =>
        segment.length > 0 &&
        segment !== '.' &&
        segment !== '..' &&
        /^[A-Za-z0-9._-]+$/.test(segment),
    ) && segments.length > 1
  );
}

function looksLikeShardedDescriptor(value: unknown): value is Record<string, unknown> {
  return (
    isRecord(value) &&
    (value.format === SHARDED_JSON_FORMAT ||
      ('parts' in value && ('kind' in value || 'count' in value)))
  );
}

/** The parts of a document split into several files, or null when it is an ordinary document. */
export function parseShardedDescriptor(
  value: unknown,
  kind: 'array' | 'object',
  url: string,
): ShardedJsonDescriptor | null {
  if (!looksLikeShardedDescriptor(value)) return null;
  if (
    !hasExactKeys(value, ['format', 'kind', 'count', 'parts']) ||
    value.format !== SHARDED_JSON_FORMAT ||
    value.kind !== kind ||
    !isNonnegativeSafeInteger(value.count) ||
    !Array.isArray(value.parts)
  ) {
    throw new Error(
      `Invalid export document ${url}: expected an exact ${SHARDED_JSON_FORMAT} ` +
        `${kind} descriptor.`,
    );
  }
  if ((value.count === 0) !== (value.parts.length === 0)) {
    throw new Error(
      `Invalid export descriptor ${url}: empty documents must have zero parts and ` +
        `non-empty documents must enumerate their parts.`,
    );
  }
  if (value.parts.length > MAX_SHARD_PARTS) {
    throw new Error(`Invalid export descriptor ${url}: too many shard parts.`);
  }

  const parts: ShardedJsonPart[] = [];
  const seenPaths = new Set<string>();
  let expectedStart = 0;
  let totalCount = 0;
  for (const [partIndex, candidate] of value.parts.entries()) {
    const expectedKeys = kind === 'array'
      ? ['path', 'start', 'count', 'bytes']
      : ['path', 'count', 'bytes'];
    if (
      !isRecord(candidate) ||
      !hasExactKeys(candidate, expectedKeys) ||
      !isSafeShardPath(candidate.path) ||
      !isPositiveSafeInteger(candidate.count) ||
      !isPositiveSafeInteger(candidate.bytes) ||
      candidate.bytes > MAX_SHARD_BYTES
    ) {
      throw new Error(
        `Invalid export descriptor ${url}: shard part ${partIndex} has malformed metadata.`,
      );
    }
    if (seenPaths.has(candidate.path)) {
      throw new Error(
        `Invalid export descriptor ${url}: shard path ${candidate.path} is repeated.`,
      );
    }
    seenPaths.add(candidate.path);
    if (kind === 'array') {
      if (!isNonnegativeSafeInteger(candidate.start) || candidate.start !== expectedStart) {
        throw new Error(
          `Invalid export descriptor ${url}: array part ${partIndex} must start at ` +
            `${expectedStart}.`,
        );
      }
      expectedStart += candidate.count;
    }
    totalCount += candidate.count;
    if (!Number.isSafeInteger(totalCount)) {
      throw new Error(`Invalid export descriptor ${url}: shard counts overflow.`);
    }
    parts.push({
      path: candidate.path,
      ...(kind === 'array' ? {start: candidate.start as number} : {}),
      count: candidate.count,
      bytes: candidate.bytes,
    });
  }
  if (totalCount !== value.count || (kind === 'array' && expectedStart !== value.count)) {
    throw new Error(
      `Invalid export descriptor ${url}: parts contain ${totalCount} entries, ` +
        `expected ${value.count}.`,
    );
  }
  return {format: SHARDED_JSON_FORMAT, kind, count: value.count, parts};
}

/** The part of an array document holding one entry; its position there is `index - part.start`. */
export function shardPartAt(
  descriptor: ShardedJsonDescriptor,
  index: number,
): ShardedJsonPart | undefined {
  return descriptor.parts.find(
    part => index >= part.start! && index < part.start! + part.count,
  );
}
