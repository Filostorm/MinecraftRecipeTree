import {readBoundedBody, sha256Hex} from './datasetRuntime.ts';

/** Request parsing, codes and secrets shared by the account-sync routes. */

export const MAX_SMALL_BODY_BYTES = 4 * 1024;
/** No vowels (no accidental words) and no characters that read alike in the Minecraft font. */
const CODE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789';
// Invisible and direction-changing characters: a name must read the way it is stored.
const UNSAFE_TEXT_PATTERN = new RegExp(
  '[\\u0000-\\u001f\\u007f-\\u009f\\u061c\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u2069\\ufeff]',
  'u',
);

export class RequestRefused extends Error {
  readonly status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function boundedText(value: unknown, maximum: number): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= maximum &&
    !UNSAFE_TEXT_PATTERN.test(value)
  );
}

export function randomSecret(): string {
  let binary = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(32))) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/gu, '-').replace(/\//gu, '_').replace(/=+$/u, '');
}

export function randomCode(length: number): string {
  // Rejection sampling keeps every alphabet character equally likely.
  const limit = 256 - (256 % CODE_ALPHABET.length);
  let code = '';
  while (code.length < length) {
    for (const byte of crypto.getRandomValues(new Uint8Array(length * 2))) {
      if (byte >= limit) continue;
      code += CODE_ALPHABET[byte % CODE_ALPHABET.length];
      if (code.length === length) break;
    }
  }
  return code;
}

/** A typed code without its spaces and dashes; null when it cannot be a code of this length. */
export function normalizeCode(value: unknown, length: number): string | null {
  if (typeof value !== 'string' || value.length > 32) return null;
  const code = value.toUpperCase().replace(/[\s-]/gu, '');
  if (code.length !== length) return null;
  return [...code].every(character => CODE_ALPHABET.includes(character)) ? code : null;
}

/** Codes are shown in two halves: `XXXX-XXXX` or `XXXXX-XXXXX`. */
export function displayCode(code: string): string {
  const half = code.length / 2;
  return `${code.slice(0, half)}-${code.slice(half)}`;
}

export function hashText(value: string): Promise<string> {
  return sha256Hex(new TextEncoder().encode(value));
}

export async function readJsonBody(request: Request, maximumBytes: number): Promise<unknown> {
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json')) {
    throw new RequestRefused('A JSON request body is required.', 415);
  }
  if (!request.body) throw new RequestRefused('A JSON request body is required.', 400);
  const bytes = await readBoundedBody(request, maximumBytes);
  if (!bytes) throw new RequestRefused('The request body is too large.', 413);
  try {
    return JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)) as unknown;
  } catch {
    throw new RequestRefused('The request body is not valid UTF-8 JSON.', 400);
  }
}

export function clientAddress(request: Request, url: URL): string | null {
  const connectingIp = request.headers.get('cf-connecting-ip')?.trim();
  if (connectingIp) return connectingIp;
  if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return 'local-development';
  return null;
}

export function tooManyRequests(error: string, windowMs: number): Response {
  return new Response(`${JSON.stringify({error})}\n`, {
    status: 429,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'Retry-After': String(Math.ceil(windowMs / 1000)),
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
