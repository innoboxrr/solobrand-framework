/**
 * Route guards for react-router v6. Use them as layout routes
 * (`<Route element={<RequireAuth />}>…</Route>`) or around an element.
 */
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation, type Location } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider.js';

/**
 * An in-app path to go back to, or null. Only `/x`: never `//host`, `/\host`,
 * a scheme, or anything with control characters — an attacker-made link must
 * not turn the login into an open redirect.
 */
export function safeRedirect(path: unknown): string | null {
  if (typeof path !== 'string' || path === '') return null;
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return null;
  if (/[\u0000-\u001f\u007f\\]/.test(path)) return null;
  return path;
}

/** Where a guest was going (`state.from` set by RequireAuth), if it is safe. */
export function intendedPath(location: Pick<Location, 'state'>): string | null {
  const state: unknown = location.state;
  if (state === null || typeof state !== 'object') return null;
  const from: unknown = (state as { from?: unknown }).from;
  if (from === null || typeof from !== 'object') return safeRedirect(from);
  const f = from as { pathname?: unknown; search?: unknown; hash?: unknown };
  const path = `${typeof f.pathname === 'string' ? f.pathname : ''}${typeof f.search === 'string' ? f.search : ''}${typeof f.hash === 'string' ? f.hash : ''}`;
  return safeRedirect(path);
}

export interface RequireAuthProps {
  /** Default: `<Outlet />` (layout route). */
  readonly children?: ReactNode;
  /** Where guests go (default `/login`); they come back afterwards. */
  readonly redirectTo?: string;
  /** Also require a verified e-mail; unverified users go to `verifyPath`. */
  readonly verified?: boolean;
  readonly verifyPath?: string;
  /** Shown while the session loads (default nothing). */
  readonly fallback?: ReactNode;
}

export function RequireAuth({ children, redirectTo = '/login', verified = false, verifyPath = '/verify-email', fallback = null }: RequireAuthProps): JSX.Element {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <>{fallback}</>;
  if (!user) return <Navigate to={redirectTo} replace state={{ from: { pathname: location.pathname, search: location.search, hash: location.hash } }} />;
  if (verified && user.email_verified_at === null && location.pathname !== verifyPath) return <Navigate to={verifyPath} replace />;
  return <>{children ?? <Outlet />}</>;
}

export interface GuestOnlyProps {
  readonly children?: ReactNode;
  /** Where signed-in users go when they did not come from a protected page (default `/`). */
  readonly redirectTo?: string;
  readonly fallback?: ReactNode;
}

export function GuestOnly({ children, redirectTo = '/', fallback = null }: GuestOnlyProps): JSX.Element {
  const { user, loading } = useAuth();
  const location = useLocation();
  if (loading) return <>{fallback}</>;
  if (user) return <Navigate to={intendedPath(location) ?? redirectTo} replace />;
  return <>{children ?? <Outlet />}</>;
}
