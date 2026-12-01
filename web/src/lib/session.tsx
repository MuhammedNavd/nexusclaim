import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Api, session, type RegisterInput, type RegisterResult, type User } from './api';

interface SessionValue {
  user: User | null;
  permissions: string[];
  loading: boolean;
  /** Idle window in minutes, as configured by the API (SESSION_IDLE_MINUTES). */
  idleTimeoutMinutes: number;
  login: (email: string, password: string) => Promise<User>;
  register: (input: RegisterInput) => Promise<RegisterResult>;
  logout: (reason?: string) => Promise<void>;
  refresh: () => Promise<void>;
  can: (permission: string) => boolean;
}

const SessionContext = createContext<SessionValue | null>(null);

/**
 * Idle sign-out. The API owns the window (SESSION_IDLE_MINUTES) and returns it
 * on sign-in and /auth/me, so this timer and the server check cannot disagree
 * about how long "idle" is. The server check is the binding one — a copied token
 * stops working — this timer just signs the tab out at the same moment.
 */
const DEFAULT_IDLE_MINUTES = 10;
const IDLE_POLL_MS = 15 * 1000;
const ACTIVITY_EVENTS = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
const SIGN_OUT_REASON_KEY = 'nexusclaim.signout-reason';
const IDLE_MINUTES_KEY = 'nexusclaim.idle-minutes';

/** Set by the API when it ends a session that went idle (server/src/sessions.js). */
export const SESSION_EXPIRED = 'SESSION_EXPIRED';

function normaliseMinutes(value: unknown): number {
  const minutes = Number(value);
  return Number.isFinite(minutes) && minutes >= 1 ? minutes : DEFAULT_IDLE_MINUTES;
}

/** The last window the server told us, so the sign-in screen can explain it. */
function storedIdleMinutes(): number {
  const raw = sessionStorage.getItem(IDLE_MINUTES_KEY);
  return raw ? normaliseMinutes(raw) : DEFAULT_IDLE_MINUTES;
}

/** Read once on the sign-in screen, then forget it. */
export function consumeSignOutReason(): string | null {
  const reason = sessionStorage.getItem(SIGN_OUT_REASON_KEY);
  if (reason) sessionStorage.removeItem(SIGN_OUT_REASON_KEY);
  return reason;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [permissions, setPermissions] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [idleTimeoutMinutes, setIdleTimeoutMinutes] = useState(storedIdleMinutes);

  const adoptIdleMinutes = useCallback((minutes: unknown) => {
    const value = normaliseMinutes(minutes);
    sessionStorage.setItem(IDLE_MINUTES_KEY, String(value));
    setIdleTimeoutMinutes(value);
  }, []);

  const refresh = useCallback(async () => {
    if (!session.token()) {
      setUser(null);
      setPermissions([]);
      setLoading(false);
      return;
    }
    try {
      const me = await Api.me();
      adoptIdleMinutes(me.idleTimeoutMinutes);
      setUser(me.user);
      setPermissions(me.permissions);
    } catch {
      session.clear();
      setUser(null);
      setPermissions([]);
    } finally {
      setLoading(false);
    }
  }, [adoptIdleMinutes]);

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
    adoptIdleMinutes(result.idleTimeoutMinutes);
    setUser(result.user);
    setPermissions(result.permissions);
    return result.user;
  }, [adoptIdleMinutes]);

  const register = useCallback(async (input: RegisterInput) => {
    const result = await Api.register(input);
    // A policyholder is signed in immediately; a staff request waits for approval.
    if (!result.pending) {
      session.set(result.token);
      adoptIdleMinutes(result.idleTimeoutMinutes);
      setUser(result.user);
      setPermissions(result.permissions);
    }
    return result;
  }, [adoptIdleMinutes]);

  const logout = useCallback(async (reason?: string) => {
    try {
      await Api.logout();
    } catch {
      // logging out locally is still correct if the session already expired
    }
    session.clear();
    // A reason survives the redirect to /login so the user is told why.
    if (reason) sessionStorage.setItem(SIGN_OUT_REASON_KEY, reason);
    setUser(null);
    setPermissions([]);
  }, []);

  useEffect(() => {
    if (!user) return;
    const idleMs = idleTimeoutMinutes * 60_000;
    let lastActivity = Date.now();
    let lastRecorded = lastActivity;

    // pointermove and scroll fire continuously; one timestamp a second is enough.
    const markActive = () => {
      const now = Date.now();
      if (now - lastRecorded < 1000) return;
      lastRecorded = now;
      lastActivity = now;
    };

    const signOutIfIdle = () => {
      if (Date.now() - lastActivity < idleMs) return;
      lastActivity = Date.now(); // guard against a second call while signing out
      void logout(SESSION_EXPIRED);
    };

    // Polling beats a reset timer per event: browsers throttle background timers
    // and sleep suspends them, and the response is still correct when it wakes.
    const poll = window.setInterval(signOutIfIdle, Math.min(IDLE_POLL_MS, idleMs));
    const onVisible = () => {
      if (document.visibilityState === 'visible') signOutIfIdle();
    };

    ACTIVITY_EVENTS.forEach((name) => window.addEventListener(name, markActive, { passive: true, capture: true }));
    window.addEventListener('focus', markActive);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      window.clearInterval(poll);
      ACTIVITY_EVENTS.forEach((name) => window.removeEventListener(name, markActive, { capture: true }));
      window.removeEventListener('focus', markActive);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [user, logout, idleTimeoutMinutes]);

  const can = useCallback((permission: string) => permissions.includes(permission), [permissions]);

  const value = useMemo(
    () => ({ user, permissions, loading, idleTimeoutMinutes, login, register, logout, refresh, can }),
    [user, permissions, loading, idleTimeoutMinutes, login, register, logout, refresh, can],
  );

  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const value = useContext(SessionContext);
  if (!value) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
