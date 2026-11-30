import 'react-native-url-polyfill/auto';

import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient } from '@supabase/supabase-js';
import { Platform } from 'react-native';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error(
    'Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in mobile/.env before starting the app.'
  );
}

const isNativeRuntime = Platform.OS === 'android' || Platform.OS === 'ios';
const isServerRuntime = typeof window === 'undefined' && !isNativeRuntime;

const serverStorage = {
  getItem: () => Promise.resolve(null),
  setItem: () => Promise.resolve(),
  removeItem: () => Promise.resolve(),
};

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: isServerRuntime ? serverStorage : AsyncStorage,
    autoRefreshToken: !isServerRuntime,
    persistSession: !isServerRuntime,
    detectSessionInUrl: false,
    skipAutoInitialize: isServerRuntime,
  },
});
