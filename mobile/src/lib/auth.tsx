import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

import { api, loadSession, setSignedOutHandler, signIn, signOut } from './api';
import { cancelReminders } from './notifications';

export type Me = {
  id: number;
  username: string;
  first_name: string;
  last_name: string;
  role: string;
  permissions: string[];
};

type AuthState = {
  ready: boolean;
  me: Me | null;
  login: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  can: (code: string) => boolean;
  /** a person who may see the whole team (managers and Admin) */
  isManager: boolean;
};

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [me, setMe] = useState<Me | null>(null);

  const loadMe = useCallback(async () => {
    const data = await api<Me>('/api/users/me/');
    setMe(data);
  }, []);

  useEffect(() => {
    setSignedOutHandler(() => setMe(null));
    (async () => {
      try {
        if (await loadSession()) await loadMe();
      } catch {
        /* no valid session: the login screen shows */
      }
      setReady(true);
    })();
  }, [loadMe]);

  const value = useMemo<AuthState>(() => {
    const perms = new Set(me?.permissions ?? []);
    return {
      ready,
      me,
      login: async (username, password) => {
        await signIn(username, password);
        await loadMe();
      },
      logout: async () => {
        await cancelReminders();
        await signOut();
      },
      can: (code) => perms.has(code),
      isManager: perms.has('reports.view') && perms.has('users.view'),
    };
  }, [ready, me, loadMe]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
