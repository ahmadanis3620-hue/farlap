import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import Storage from 'expo-sqlite/kv-store';
import { AppState, Platform } from 'react-native';

/**
 * The connection to the optional social backend. It is null when the build has
 * no backend address, and then everything except the social parts still works.
 */
export const supabase: SupabaseClient | null = connect();

/** False means the social parts should be explained, not offered. */
export const isSocialAvailable = (): boolean => supabase !== null;

function connect(): SupabaseClient | null {
  const { supabaseUrl: url, supabaseKey: key } = (Constants.expoConfig?.extra ?? {}) as { supabaseUrl?: string; supabaseKey?: string };
  // A mistyped address must not stop the app from starting.
  if (!key || !url || !/^https?:\/\/[^/\s]+/.test(url)) return null;
  const client = createClient(url, key, {
    auth: {
      // Keeps people signed in after a restart. A session can be larger than
      // expo-secure-store holds, so it lives in the app's private SQLite
      // storage. Browsers use localStorage, the library's default.
      storage: Platform.OS === 'web' ? undefined : Storage,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: false,
    },
    // By itself the library repeats a failed read three times, so people would wait 7 seconds longer to hear that they are offline.
    db: { timeout: 20_000, retry: false },
  });
  if (Platform.OS !== 'web') {
    // Timers do not run reliably in the background, so renew only while visible.
    AppState.addEventListener('change', (state) => {
      void (state === 'active' ? client.auth.startAutoRefresh() : client.auth.stopAutoRefresh());
    });
  }
  return client;
}
