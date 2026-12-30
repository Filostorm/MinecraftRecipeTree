import {NATIVE_API_ORIGIN} from '../account/supabaseClient.native';

/** Sends a request with a world's own token; never with the account session. */
export function worldFetch(token: string | null, path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(`${NATIVE_API_ORIGIN}${path}`, {...init, headers, credentials: 'omit', redirect: 'error'});
}
