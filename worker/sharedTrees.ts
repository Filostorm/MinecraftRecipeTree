import {describeTreeDocument, requestOriginAllowed, MAX_SYNC_TREE_BYTES} from './accountSync.ts';
import {ensureAccountSyncSchema} from './accountSyncSchema.ts';
import {type D1Database, type DatasetRuntime, methodNotAllowed, noStoreJson} from './datasetRuntime.ts';
import {LIMIT_WINDOW_MS, overLimit, recordAttempt, requireClientHash} from './requestLimits.ts';
import {
  RequestRefused,
  hashText,
  isRecord,
  normalizeCode,
  randomCode,
  readJsonBody,
  tooManyRequests,
} from './syncRequests.ts';
import {ensureUserAccountSchema} from './userAccounts.ts';

/**
 * A link to one tree, as it was when the link was made. Making or opening one needs no account.
 * The same tree always gets the same link, and a link nobody opens for half a year is cleared.
 */

export const SHARED_TREES_ROUTE = '/api/shared-trees';
/** The address people see; the app itself reads the code from `/?tree=`. */
export const SHARED_TREE_PAGE_PREFIX = '/t/';
export const SHARED_TREE_CODE_LENGTH = 10;
const MAX_NEW_LINKS = 40;
const DAY_MS = 24 * 60 * 60 * 1000;
const UNOPENED_LIFETIME_MS = 180 * DAY_MS;

export function sharedTreeRedirect(url: URL): Response {
  const target = new URL('/', url.origin);
  const code = normalizeCode(url.pathname.slice(SHARED_TREE_PAGE_PREFIX.length), SHARED_TREE_CODE_LENGTH);
  if (code) target.searchParams.set('tree', code);
  return new Response(null, {
    status: 302,
    headers: {Location: target.toString(), 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer'},
  });
}

async function shareTree(request: Request, db: D1Database, url: URL): Promise<Response> {
  const body = await readJsonBody(request, MAX_SYNC_TREE_BYTES + 1024);
  let document: string;
  try {
    document = describeTreeDocument(isRecord(body) ? body.document : null).serialized;
  } catch (error) {
    throw new RequestRefused(error instanceof Error ? error.message : 'The tree is not valid.', 400);
  }
  const clientHash = await requireClientHash(request, url);
  const now = Date.now();
  if (await overLimit(db, clientHash, 'share', MAX_NEW_LINKS, now)) {
    return tooManyRequests('Too many new links. Try again in a few minutes.', LIMIT_WINDOW_MS);
  }
  await recordAttempt(db, clientHash, 'share', now);
  // When it was written out says nothing about the tree itself.
  const {createdAt: _createdAt, ...content} = JSON.parse(document) as Record<string, unknown>;
  const contentHash = await hashText(JSON.stringify(content));
  const cleaned = await db
    .prepare(
      `DELETE FROM shared_trees WHERE code IN (
         SELECT code FROM shared_trees WHERE opened_at < ? LIMIT 20)`,
    )
    .bind(now - UNOPENED_LIFETIME_MS)
    .run();
  if (!cleaned.success) console.warn('Unused tree links could not be removed.');
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const saved = await db
      .prepare(
        `INSERT INTO shared_trees (code, content_hash, document, created_at, opened_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (content_hash) DO UPDATE SET opened_at = excluded.opened_at
         ON CONFLICT (code) DO NOTHING
         RETURNING code`,
      )
      .bind(randomCode(SHARED_TREE_CODE_LENGTH), contentHash, document, now, now)
      .all<{code: string}>();
    if (!saved.success) throw new Error('A tree link could not be saved.');
    const code = saved.results?.[0]?.code;
    if (code) return noStoreJson({code, url: `${url.origin}${SHARED_TREE_PAGE_PREFIX}${code}`});
  }
  throw new Error('A unique tree link could not be allocated.');
}

async function openTree(db: D1Database, typed: string): Promise<Response> {
  const code = normalizeCode(typed, SHARED_TREE_CODE_LENGTH);
  const row = code
    ? await db
        .prepare('SELECT document, opened_at FROM shared_trees WHERE code = ? LIMIT 1')
        .bind(code)
        .first<{document: string; opened_at: number}>()
    : null;
  if (!row) return noStoreJson({error: 'This tree link no longer works. Ask for a new one.'}, 404);
  const now = Date.now();
  if (now - row.opened_at >= DAY_MS) {
    const touched = await db
      .prepare('UPDATE shared_trees SET opened_at = ? WHERE code = ?')
      .bind(now, code)
      .run();
    if (!touched.success) console.warn('The last use of a tree link could not be saved.');
  }
  return noStoreJson({document: JSON.parse(row.document) as unknown});
}

export async function handleSharedTrees(
  request: Request,
  runtime: DatasetRuntime,
  url: URL,
): Promise<Response> {
  const db = runtime.DB;
  if (!db) return noStoreJson({error: 'Tree links are unavailable.'}, 503);
  const making = url.pathname === SHARED_TREES_ROUTE;
  try {
    if (making && request.method !== 'POST') return methodNotAllowed('POST');
    if (!making && request.method !== 'GET') return methodNotAllowed('GET');
    // The game and the app send no origin; another website may not make links here.
    if (making && request.headers.has('origin') && !requestOriginAllowed(request, url)) {
      return noStoreJson({error: 'Cross-origin requests are not allowed.'}, 403);
    }
    await ensureUserAccountSchema(db);
    await ensureAccountSyncSchema(db);
    return making
      ? await shareTree(request, db, url)
      : await openTree(db, url.pathname.slice(SHARED_TREES_ROUTE.length + 1));
  } catch (error) {
    if (error instanceof RequestRefused) return noStoreJson({error: error.message}, error.status);
    console.error('A tree link request failed.', {path: url.pathname, error});
    return noStoreJson({error: 'Tree links are unavailable.'}, 503);
  }
}
