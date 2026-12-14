import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import api, { clearTokens } from '../api/client';

const AuthContext = createContext();

const FullPageLoader = () => (
  <div
    role="status"
    aria-live="polite"
    style={{
      minHeight: '100vh',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '16px',
      background: '#f8fafc',
      color: '#475569',
      fontSize: '14px',
    }}
  >
    <style>{'@keyframes auth-spin{to{transform:rotate(360deg)}}'}</style>
    <span
      aria-hidden="true"
      style={{
        width: '32px',
        height: '32px',
        borderRadius: '50%',
        border: '3px solid #e2e8f0',
        borderTopColor: '#7c3aed',
        animation: 'auth-spin 0.8s linear infinite',
      }}
    />
    <span>Loading your workspace…</span>
  </div>
);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  // Only show the loader when there is a session to restore; a visitor with
  // no token goes straight to the login page without a flash.
  const [loading, setLoading] = useState(() => Boolean(localStorage.getItem('access_token')));

  const fetchUser = useCallback(async () => {
    try {
      const res = await api.get('users/me/');
      setUser(res.data);
      return res.data;
    } catch {
      setUser(null);
      return null;
    }
  }, []);

  const login = useCallback(async (username, password) => {
    try {
      const res = await api.post('token/', { username, password });
      localStorage.setItem('access_token', res.data.access);
      localStorage.setItem('refresh_token', res.data.refresh);
      const me = await fetchUser();
      if (!me) {
        clearTokens();
        return false;
      }
      return true;
    } catch (err) {
      console.error('Login failed', err);
      return false;
    }
  }, [fetchUser]);

  const logout = useCallback(() => {
    // Best effort: revoke the refresh token on the server so it cannot be reused.
    // Never block or fail the logout on it.
    const refresh = localStorage.getItem('refresh_token');
    if (refresh) {
      api.post('token/blacklist/', { refresh }).catch(() => {});
    }
    clearTokens();
    setUser(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    const checkAuth = async () => {
      try {
        if (localStorage.getItem('access_token')) {
          await fetchUser();
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    checkAuth();
    return () => {
      cancelled = true;
    };
  }, [fetchUser]);

  const value = useMemo(() => ({ user, login, logout, loading }), [user, login, logout, loading]);

  return (
    <AuthContext.Provider value={value}>
      {loading ? <FullPageLoader /> : children}
    </AuthContext.Provider>
  );
};

// Kept next to the provider: many files import { useAuth } from this module.
// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);
