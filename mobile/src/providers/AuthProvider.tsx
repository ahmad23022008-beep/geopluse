import { AppState } from 'react-native';
import type { Session } from '@supabase/supabase-js';
import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from 'react';

import { supabase } from '@/lib/supabase';
import { getEmployeeProfile, type EmployeeProfile } from '@/services/employee';
import { AuthContext, type AuthContextValue } from './AuthContext';

function updateAuthRefresh(status: string | null | undefined): void {
  if (status === 'active') {
    void supabase.auth.startAutoRefresh();
  } else {
    supabase.auth.stopAutoRefresh();
  }
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [session, setSession] = useState<Session | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<EmployeeProfile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (!active) return;
      setSession(nextSession);
      setAuthReady(true);
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setProfileError(`Sesi login gagal dipulihkan: ${error.message}`);
      setSession(data.session);
      setAuthReady(true);
    });

    updateAuthRefresh(AppState.currentState);
    const appStateSubscription = AppState.addEventListener('change', updateAuthRefresh);
    return () => {
      active = false;
      subscription.unsubscribe();
      appStateSubscription.remove();
      supabase.auth.stopAutoRefresh();
    };
  }, []);

  const refreshProfile = useCallback(async () => {
    if (!session?.user.id) {
      setProfile(null);
      return;
    }

    setProfileLoading(true);
    setProfileError(null);
    try {
      const currentProfile = await getEmployeeProfile(session.user.id);
      setProfile(currentProfile);
    } catch (error) {
      setProfile(null);
      setProfileError(error instanceof Error ? error.message : 'Profil karyawan gagal dimuat.');
    } finally {
      setProfileLoading(false);
    }
  }, [session?.user.id]);

  useEffect(() => {
    if (!session) {
      setProfile(null);
      setProfileError(null);
      setProfileLoading(false);
      return;
    }
    void refreshProfile();
  }, [refreshProfile, session]);

  const signOut = useCallback(async () => {
    const { error } = await supabase.auth.signOut();
    if (error) throw new Error(`Logout gagal: ${error.message}`);
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    session,
    profile,
    authReady,
    profileLoading,
    profileError,
    refreshProfile,
    signOut,
  }), [authReady, profile, profileError, profileLoading, refreshProfile, session, signOut]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
