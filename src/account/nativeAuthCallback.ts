export const NATIVE_AUTH_CALLBACK = 'minecraft-recipe-tree://auth/callback';

function returnedUrl(value: string): URL {
  const url = new URL(value);
  if (`${url.protocol}//${url.host}${url.pathname}` !== NATIVE_AUTH_CALLBACK) {
    throw new Error('The sign-in response did not return to Recipe Tree.');
  }
  return url;
}

export function nativeAuthCode(value: string): string {
  const url = returnedUrl(value);
  if (url.searchParams.has('error')) throw new Error(url.searchParams.get('error_description') ?? 'Sign-in failed.');
  const codes = url.searchParams.getAll('code');
  if (codes.length !== 1 || !codes[0] || codes[0].length > 4096) throw new Error('The sign-in service did not return a valid code.');
  return codes[0];
}

/** Google's reply, which our site hands over after the `#`. */
export function nativeAuthReply(value: string): URLSearchParams {
  return new URLSearchParams(returnedUrl(value).hash.slice(1));
}
