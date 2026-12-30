import type {SupabaseClient} from '@supabase/supabase-js';
import {finishGoogleSignIn, prepareGoogleSignIn, type PendingGoogleSignIn} from './googleSignIn.ts';
import type {SignInProvider} from './signInProviders.ts';

const PENDING_GOOGLE_SIGN_IN_KEY = 'recipe-tree:google-sign-in';

export async function performProviderSignIn(client: SupabaseClient, provider: SignInProvider, redirectTo: string): Promise<void> {
  if (provider === 'google') {
    const {pending, url} = await prepareGoogleSignIn('web', window.location.origin);
    // This tab leaves for Google's page and needs these again when it comes back.
    window.sessionStorage.setItem(PENDING_GOOGLE_SIGN_IN_KEY, JSON.stringify(pending));
    window.location.assign(url);
    return;
  }
  const {error} = await client.auth.signInWithOAuth({provider, options: {redirectTo}});
  if (error) throw error;
}

/** Finishes the Google sign-in this page was just returned from, if there is one. */
export async function completeProviderSignIn(client: SupabaseClient): Promise<void> {
  const reply = new URLSearchParams(window.location.hash.slice(1));
  if (!reply.has('google_state')) return;
  // The reply works like a password for a few minutes, so it leaves the address bar first.
  window.history.replaceState(window.history.state, '', `${window.location.pathname}${window.location.search}`);
  const saved = window.sessionStorage.getItem(PENDING_GOOGLE_SIGN_IN_KEY);
  window.sessionStorage.removeItem(PENDING_GOOGLE_SIGN_IN_KEY);
  if (!saved) throw new Error('This Google sign-in was started in another tab. Please try again.');
  await finishGoogleSignIn(client, JSON.parse(saved) as PendingGoogleSignIn, reply);
}
