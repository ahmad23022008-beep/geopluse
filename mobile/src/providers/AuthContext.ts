import { createContext } from 'react';
import type { Session } from '@supabase/supabase-js';

import type { EmployeeProfile } from '@/services/employee';

export interface AuthContextValue {
  session: Session | null;
  profile: EmployeeProfile | null;
  authReady: boolean;
  profileLoading: boolean;
  profileError: string | null;
  refreshProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
