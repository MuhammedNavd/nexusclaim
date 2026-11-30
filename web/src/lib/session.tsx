import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Api, session, type RegisterInput, type RegisterResult, type User } from './api';

interface SessionValue {
  user: User | null;
  permissions: string[];
  loading: boolean;
  login: (email: string, password: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<RegisterResult>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
}

const SessionContext = createContext<SessionValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!session.token()) {
      setUser(null);
      setPermissions([]);
      setLoading(false);
      return;
    }
    try {
      const me = await Api.me();
      setUser(me.user);
      setPermissions(me.permissions);
    } catch {
      session.clear();
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onSignedOut = () => {
      setUser(null);
      setPermissions([]);
    };
    window.addEventListener('nexusclaim:signed-out', onSignedOut);
    return () => window.removeEventListener('nexusclaim:signed-out', onSignedOut);
  }, []);

  const login = useCallback(async (email: string, password: string) => {
    const result = await Api.login(email, password);
    session.set(result.token);
    setUser(result.user);
    setPermissions(result.permissions);
    return result.user;
  }, []);

  const register = useCallback(async (input: RegisterInput) => {
    const result = await Api.register(input);
    // A policyholder is signed in immediately; a staff request waits for approval.
    if (!result.pending) {
      session.set(result.token);
      setUser(result.user);
      setPermissions(result.permissions);
    }
    return result;
  }, []);

  const logout = useCallback(async () => {
    try {
      await Api.logout();
    } catch {
      // logging out locally is still correct if the session already expired
    }
    session.clear();
    setUser(null);
    setPermissions([]);
  }, []);

  const can = useCallback((permission: string) => permissions.includes(permission), [permissions]);

  const value = useMemo(
    () => ({ user, permissions, loading, login, register, logout, refresh, can }),
    [user, permissions, loading, login, register, logout, refresh, can],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
