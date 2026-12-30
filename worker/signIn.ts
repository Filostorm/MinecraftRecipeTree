import {NATIVE_AUTH_CALLBACK} from '../src/account/nativeAuthCallback.ts';
import {
  GOOGLE_RETURN_PATH,
  NONCE_HASH_PATTERN,
  SIGN_IN_START_PATH,
  SIGN_IN_STATE_PATTERN,
} from '../src/account/signInRoutes.ts';
import {GOOGLE_CLIENT_ID} from '../src/account/supabaseConfig.ts';
import {
  type DatasetRuntime,
  methodNotAllowed,
  noStoreJson,
  readBoundedBody,
} from './datasetRuntime.ts';
import {supabaseProjectUrl} from './userAccounts.ts';

const GOOGLE_SIGN_IN_PAGE = 'https://accounts.google.com/o/oauth2/v2/auth';
const MAX_GOOGLE_REPLY_BYTES = 16 * 1024;
const PKCE_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/u;
/** The three parts of every signed token; the account service checks the signature. */
const ID_TOKEN_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;

/** Sends the browser on. The destination is always one of a few fixed addresses. */
function redirect(status: 302 | 303, location: string): Response {
  return new Response(null, {status, headers: {Location: location, 'Cache-Control': 'no-store'}});
}

function malformed(): Response {
  return noStoreJson({error: 'This sign-in link is not valid. Start again from Recipe Tree.'}, 400);
}

function openGoogle(url: URL): Response {
  const state = url.searchParams.get('state') ?? '';
  const nonce = url.searchParams.get('nonce') ?? '';
  if (!SIGN_IN_STATE_PATTERN.test(state) || !NONCE_HASH_PATTERN.test(nonce)) return malformed();
  const query = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: `${url.origin}${GOOGLE_RETURN_PATH}`,
    response_type: 'id_token',
    response_mode: 'form_post',
    scope: 'openid email profile',
    state,
    nonce,
  });
  return redirect(302, `${GOOGLE_SIGN_IN_PAGE}?${query}`);
}

/** Discord and Apple return to the account service; only the app starts them from this page. */
function openAccountService(runtime: DatasetRuntime, url: URL, provider: string): Response {
  const challenge = url.searchParams.get('code_challenge') ?? '';
  if (!PKCE_CHALLENGE_PATTERN.test(challenge)) return malformed();
  const query = new URLSearchParams({
    provider,
    redirect_to: NATIVE_AUTH_CALLBACK,
    code_challenge: challenge,
    code_challenge_method: 's256',
  });
  return redirect(302, `${supabaseProjectUrl(runtime.SUPABASE_URL)}/auth/v1/authorize?${query}`);
}

/**
 * Hands Google's reply to the app or page that asked for it, after a `#` so it stays out of
 * server logs. This route checks no identity: the device only accepts a reply to its own request,
 * and the account service checks Google's signature.
 */
async function returnFromGoogle(request: Request, url: URL): Promise<Response> {
  const body = await readBoundedBody(request, MAX_GOOGLE_REPLY_BYTES);
  if (!body) return noStoreJson({error: 'The sign-in reply is too large.'}, 413);
  const form = new URLSearchParams(new TextDecoder().decode(body));
  const state = form.get('state') ?? '';
  const surface = SIGN_IN_STATE_PATTERN.exec(state)?.[1];
  if (!surface) return malformed();
  const reply = new URLSearchParams({google_state: state});
  const token = form.get('id_token') ?? '';
  if (ID_TOKEN_PATTERN.test(token)) {
    reply.set('google_id_token', token);
  } else {
    const cancelled = form.get('error') === 'access_denied';
    if (!cancelled) console.error('Google did not complete a sign-in.', {error: form.get('error')?.slice(0, 80)});
    reply.set('google_error', cancelled ? 'access_denied' : 'failed');
  }
  return redirect(303, `${surface === 'app' ? NATIVE_AUTH_CALLBACK : `${url.origin}/`}#${reply}`);
}

export async function handleSignIn(
  request: Request,
  runtime: DatasetRuntime,
  url: URL,
): Promise<Response> {
  if (url.pathname === SIGN_IN_START_PATH) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    const provider = url.searchParams.get('provider');
    if (provider === 'google') return openGoogle(url);
    if (provider === 'discord' || provider === 'apple') return openAccountService(runtime, url, provider);
    return malformed();
  }
  if (url.pathname === GOOGLE_RETURN_PATH) {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return returnFromGoogle(request, url);
  }
  return noStoreJson({error: 'Not found.'}, 404);
}
