export type SignInProvider = 'discord' | 'google' | 'apple';

export const SIGN_IN_PROVIDERS: readonly SignInProvider[] = ['discord', 'google', 'apple'];

export const SIGN_IN_PROVIDER_NAMES: Record<SignInProvider, string> = {
  discord: 'Discord',
  google: 'Google',
  apple: 'Apple',
};
