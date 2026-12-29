import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, renewSessionIfDue } from '../api/client';
import type { PublicAuthConfig, User } from '../lib/types';

interface AuthContextValue {
  user: User | null;
  authConfig: PublicAuthConfig | null;
  loading: boolean;
  setUser: (user: User | null) => void;
  refreshUser: () => Promise<void>;
  refreshConfig: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authConfig, setAuthConfig] = useState<PublicAuthConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const refreshConfig = useCallback(async () => {
    try {
      const cfg = await api.auth.config();
      setAuthConfig(cfg);
    } catch {
      // Leave previous config
    }
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api.auth.me();
      setUser(res.user);
    } catch {
      setUser(null);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      await Promise.all([refreshConfig(), refreshUser()]);
      if (active) setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [refreshConfig, refreshUser]);

  // Download links and media previews cannot renew an expired sign-in themselves, so keep it fresh
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    renewSessionIfDue();
    const timer = window.setInterval(renewSessionIfDue, 60_000);
    window.addEventListener('focus', renewSessionIfDue);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', renewSessionIfDue);
    };
  }, [userId]);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } finally {
      setUser(null);
    }
  }, []);

  return (
    <AuthContext.Provider value={{ user, authConfig, loading, setUser, refreshUser, refreshConfig, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
