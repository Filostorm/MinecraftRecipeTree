import {worldFetch} from '../sync/worldFetch';
import {type PortableRecipeTree, parsePortableTree} from './portableTree';

async function readJson(response: Response, problem: string): Promise<Record<string, unknown>> {
  const body = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (response.ok && body) return body;
  throw new Error(typeof body?.error === 'string' ? body.error : problem);
}

/** Stores a tree as it is now and returns its link. */
export async function createSharedTreeLink(json: string): Promise<string> {
  const problem = 'The link could not be made. Check your connection and try again.';
  const body = await readJson(
    await worldFetch(null, '/api/shared-trees', {
      method: 'POST',
      headers: {'Content-Type': 'application/json'},
      body: `{"document":${json}}`,
    }),
    problem,
  );
  if (typeof body.url !== 'string') throw new Error(problem);
  return body.url;
}

export async function fetchSharedTree(code: string): Promise<PortableRecipeTree> {
  const body = await readJson(
    await worldFetch(null, `/api/shared-trees/${code}`),
    'The shared tree could not be loaded. Check your connection and try again.',
  );
  return parsePortableTree(JSON.stringify(body.document));
}
