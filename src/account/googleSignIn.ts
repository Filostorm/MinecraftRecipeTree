import type {SupabaseClient} from '@supabase/supabase-js';
import {SIGN_IN_START_PATH, type SignInSurface} from './signInRoutes.ts';

export interface PendingGoogleSignIn {
  /** Comes back with Google's reply, which shows that the reply answers this request. */
  state: string;
  /** Stays on this device. Google signs its hash, so a copied reply is useless elsewhere. */
  nonce: string;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteCount: number): string {
  return hex(crypto.getRandomValues(new Uint8Array(byteCount)));
}

/** A new sign-in, and the page to open for it. */
export async function prepareGoogleSignIn(
  surface: SignInSurface,
  siteOrigin: string,
): Promise<{pending: PendingGoogleSignIn; url: string}> {
  const pending = {state: `${surface}.${randomHex(24)}`, nonce: randomHex(32)};
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pending.nonce));
  const query = new URLSearchParams({
    provider: 'google',
    state: pending.state,
    nonce: hex(new Uint8Array(digest)),
  });
  return {pending, url: `${siteOrigin}${SIGN_IN_START_PATH}?${query}`};
}

/** Signs in with Google's reply. Does nothing when the person cancelled. */
export async function finishGoogleSignIn(
  client: SupabaseClient,
  pending: PendingGoogleSignIn,
  reply: URLSearchParams,
): Promise<void> {
  if (reply.get('google_state') !== pending.state) {
    throw new Error('Google answered a different sign-in. Please try again.');
  }
  const failure = reply.get('google_error');
  if (failure === 'access_denied') return;
  const token = reply.get('google_id_token');
  if (failure || !token) throw new Error('Google could not complete the sign-in. Please try again.');
  const {error} = await client.auth.signInWithIdToken({
    provider: 'google',
    token,
    nonce: pending.nonce,
  });
  if (error) throw error;
}
