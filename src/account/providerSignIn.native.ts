import type {SupabaseClient} from '@supabase/supabase-js';
import {openAuthSessionAsync} from 'expo-web-browser';
import {finishGoogleSignIn, prepareGoogleSignIn} from './googleSignIn.ts';
import {nativeAuthCode, nativeAuthReply, NATIVE_AUTH_CALLBACK} from './nativeAuthCallback';
import {SIGN_IN_PROVIDER_NAMES, type SignInProvider} from './signInProviders';
import {SIGN_IN_START_PATH} from './signInRoutes';
import {NATIVE_API_ORIGIN} from './supabaseClient.native';

let signingIn = false;
export async function performProviderSignIn(client: SupabaseClient, provider: SignInProvider, _redirectTo: string): Promise<void> {
  if (signingIn) throw new Error('A sign-in window is already open.');
  signingIn = true;
  try {
    if (provider === 'google') await signInWithGoogle(client);
    else await signInThroughAccountService(client, provider);
  } finally { signingIn = false; }
}

/** Google's reply comes back inside `openAuthSessionAsync`, so a new launch has nothing to finish. */
export async function completeProviderSignIn(_client: SupabaseClient): Promise<void> {}

async function signInWithGoogle(client: SupabaseClient): Promise<void> {
  const {pending, url} = await prepareGoogleSignIn('app', NATIVE_API_ORIGIN);
  const returned = await openSignInPage(url);
  if (returned) await finishGoogleSignIn(client, pending, nativeAuthReply(returned));
}

async function signInThroughAccountService(client: SupabaseClient, provider: SignInProvider): Promise<void> {
  const name = SIGN_IN_PROVIDER_NAMES[provider];
  const {data, error} = await client.auth.signInWithOAuth({
    provider, options: {redirectTo: NATIVE_AUTH_CALLBACK, skipBrowserRedirect: true},
  });
  if (error) throw error;
  if (!data.url) throw new Error(`${name} sign-in URL was not returned.`);
  const request = new URL(data.url).searchParams;
  const challenge = request.get('code_challenge');
  if (!challenge || request.get('code_challenge_method') !== 's256') {
    throw new Error(`Secure ${name} sign-in requires SHA-256 PKCE.`);
  }
  // Our own page forwards to the account service, so the iPhone's prompt names our site.
  const query = new URLSearchParams({provider, code_challenge: challenge});
  const returned = await openSignInPage(`${NATIVE_API_ORIGIN}${SIGN_IN_START_PATH}?${query}`);
  if (!returned) return;
  const {error: exchangeError} = await client.auth.exchangeCodeForSession(nativeAuthCode(returned));
  if (exchangeError) throw exchangeError;
}

/** The address the sign-in returned to, or null when the person closed the page. */
async function openSignInPage(url: string): Promise<string | null> {
  const result = await openAuthSessionAsync(url, NATIVE_AUTH_CALLBACK);
  if (result.type === 'cancel' || result.type === 'dismiss') return null;
  if (result.type !== 'success') throw new Error('The sign-in browser could not complete authentication.');
  return result.url;
}
