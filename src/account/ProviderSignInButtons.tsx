import React, {useState} from 'react';
import {ActivityIndicator, Platform, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {ProviderIcon} from '../components/ProviderIcon';
import {SIGN_IN_PROVIDER_NAMES, SIGN_IN_PROVIDERS, type SignInProvider} from './signInProviders';

const compact = Platform.OS === 'web';

/** The same choices, at equal size, wherever an account can be signed in to. */
export function ProviderSignInButtons({pending, onSignIn}: {
  pending: boolean;
  onSignIn(provider: SignInProvider): void;
}) {
  const [chosen, setChosen] = useState<SignInProvider | null>(null);
  return (
    <View style={styles.list}>
      {SIGN_IN_PROVIDERS.map(provider => {
        const busy = pending && chosen === provider;
        const discord = provider === 'discord';
        return (
          <TouchableOpacity
            key={provider}
            accessibilityRole="button"
            accessibilityState={{disabled: pending, busy}}
            disabled={pending}
            style={[styles.button, discord ? styles.discord : styles.light, pending && styles.pending]}
            onPress={() => {
              setChosen(provider);
              onSignIn(provider);
            }}>
            {busy
              ? <ActivityIndicator color={discord ? '#FFFFFF' : '#1F1F1F'} />
              : <ProviderIcon provider={provider} size={compact ? 18 : 20} />}
            <Text style={[styles.label, discord ? styles.discordLabel : styles.lightLabel]}>
              {busy ? 'Signing in…' : `Continue with ${SIGN_IN_PROVIDER_NAMES[provider]}`}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {gap: compact ? 8 : 10},
  button: {minHeight: compact ? 40 : 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: compact ? 8 : 10, paddingHorizontal: 13, borderRadius: compact ? 7 : 8},
  discord: {backgroundColor: '#5865F2'},
  light: {backgroundColor: '#FFFFFF'},
  pending: {opacity: 0.7},
  label: {fontSize: compact ? 12 : 15, fontWeight: '700'},
  discordLabel: {color: '#FFFFFF'},
  lightLabel: {color: '#1F1F1F'},
});
