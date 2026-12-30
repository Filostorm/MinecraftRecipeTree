/**
 * Google's page and the iPhone's sign-in prompt show people the address a sign-in goes through.
 * These routes are on our own site, so that address is ours and not the account service's.
 */
export const SIGN_IN_ROUTE_PREFIX = '/api/auth/sign-in/';
export const SIGN_IN_START_PATH = `${SIGN_IN_ROUTE_PREFIX}start`;
/** Also listed as a return address in Google Cloud; Google refuses the sign-in if they differ. */
export const GOOGLE_RETURN_PATH = `${SIGN_IN_ROUTE_PREFIX}google`;

/** Where a sign-in was started, and so where Google's reply has to go. */
export type SignInSurface = 'app' | 'web';

/** The surface, then a random part that only the device which asked knows. */
export const SIGN_IN_STATE_PATTERN = /^(app|web)\.[0-9a-f]{48}$/u;
export const NONCE_HASH_PATTERN = /^[0-9a-f]{64}$/u;
