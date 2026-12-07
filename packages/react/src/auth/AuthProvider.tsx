/**
 * Session state for the app: loads `/auth/session` once (`/auth/me` on a server without it), and exposes the
 * `AuthState` contract (login, register, logout, password reset) plus a few
 * extras the screens use (verifyEmail, resendVerification, refresh, client).
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { AuthState } from '../index.js';
import { createApiClient, isApiError, type SoloApiClient } from '../api/client.js';
import { useI18n } from '../i18n/index.js';

export type AuthUser = NonNullable<AuthState['user']>;

export interface AuthContextValue extends AuthState {
  /** Re-reads `/auth/session`. */
  refresh(): Promise<void>;
  /** Confirms an e-mail with the token from the link; updates `user`. */
  verifyEmail(token: string): Promise<void>;
  /** Sends a new verification link (the answer is the same either way). */
  resendVerification(): Promise<void>;
  /** The API client the provider uses (same CSRF token). */
  readonly client: SoloApiClient;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthProviderProps {
  /** Your client; default `createApiClient()` (same origin, UI locale). */
  readonly client?: SoloApiClient;
  /** Where the auth routes live (default `/auth`). */
  readonly prefix?: string;
  readonly children?: ReactNode;
}

function readUser(value: unknown): AuthUser | null {
  if (value === null || typeof value !== 'object') return null;
  const u = (value as { user?: unknown }).user;
  if (u === null || typeof u !== 'object') return null;
  const r = u as Record<string, unknown>;
  if (typeof r.id !== 'number' || typeof r.email !== 'string') return null;
  return {
    id: r.id,
    email: r.email,
    name: typeof r.name === 'string' ? r.name : null,
    email_verified_at: typeof r.email_verified_at === 'string' ? r.email_verified_at : null,
  };
}

export function AuthProvider({ client: given, prefix = '/auth', children }: AuthProviderProps): JSX.Element {
  const { locale } = useI18n();
  const localeRef = useRef(locale);
  localeRef.current = locale;
  const [own] = useState(() => given ?? createApiClient('', { locale: () => localeRef.current }));
  const client = given ?? own;

  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const alive = useRef(true);
  /**
   * Bumped by every change of who is signed in (a /me read, login, logout). A /me reply
   * only lands if nothing changed since it was asked for, so a slow /me that started as a
   * guest cannot overwrite the user who signed in meanwhile (AUD-13).
   */
  const epoch = useRef(0);

  const refresh = useCallback(async (): Promise<void> => {
    const mine = ++epoch.current;
    const current = (): boolean => alive.current && mine === epoch.current;
    try {
      // `/session` answers a guest with `{ user: null }` (200), so a public page leaves no red 401
      // in the console; a server before 0.1.22 has no such route (404): then `/me`, as before.
      let me: unknown;
      try {
        me = await client.get<unknown>(`${prefix}/session`);
      } catch (e) {
        if (!isApiError(e) || e.code !== 'not_found') throw e;
        me = await client.get<unknown>(`${prefix}/me`);
      }
      if (current()) setUser(readUser(me));
    } catch (e) {
      // 401 is "a guest"; any other failure also leaves nobody signed in.
      if (current()) setUser(null);
      if (!isApiError(e)) throw e;
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [client, prefix]);

  useEffect(() => {
    alive.current = true;
    void refresh();
    return () => {
      alive.current = false;
    };
  }, [refresh]);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      loading,
      client,
      refresh,
      async login(email, password) {
        const data = await client.post<unknown>(`${prefix}/login`, { email, password });
        // The login rotates the session; the client already took the new X-CSRF-Token.
        const next = readUser(data);
        if (next) {
          epoch.current++;
          setUser(next);
          setLoading(false);
        } else await refresh();
      },
      async register(input) {
        const body: Record<string, string> = { email: input.email, password: input.password };
        if (input.name !== undefined && input.name !== '') body.name = input.name;
        // 202 and the same answer whatever the address: no session starts here.
        await client.post<unknown>(`${prefix}/register`, body);
      },
      async logout() {
        try {
          await client.post<unknown>(`${prefix}/logout`);
        } catch (e) {
          // Already signed out (401/419) is still signed out. Anything else (offline, 5xx,
          // 429) means the server may still hold the session: keep the user and let the
          // caller say so, or on a shared computer the next person would be signed in (AUD-12).
          if (!isApiError(e) || (e.code !== 'unauthenticated' && e.code !== 'csrf_mismatch')) throw e;
        }
        epoch.current++;
        setUser(null);
        client.clearCsrf();
      },
      async requestPasswordReset(email) {
        await client.post<unknown>(`${prefix}/forgot-password`, { email });
      },
      async resetPassword(token, password) {
        await client.post<unknown>(`${prefix}/password/reset`, { token, password, password_confirmation: password });
      },
      async verifyEmail(token) {
        await client.post<unknown>(`${prefix}/email/verify`, { token });
        // Re-read the session instead of trusting the body: the page may verify
        // before /me has answered, or in a browser signed in as someone else.
        await refresh();
      },
      async resendVerification() {
        await client.post<unknown>(`${prefix}/email/resend`);
      },
    }),
    [user, loading, client, prefix, refresh],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** The session: `{ user, loading, login, logout, ... }`. Throws outside an AuthProvider. */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth() must be used inside <AuthProvider>.');
  return value;
}
