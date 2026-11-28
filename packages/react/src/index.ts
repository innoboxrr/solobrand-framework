/**
 * @solobrand/react — public contracts (FROZEN by F0). Implemented by F6 (P24-61).
 * Built with Vite; served as the app's static assets, the API under /api.
 * F6 exports: createApiClient(base?), AuthProvider, useAuth(), RequireAuth,
 * LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage,
 * and the kit (Button, Input, Card, Table, Modal, EmptyState, Badge), light/dark via CSS variables.
 */
export interface ApiError {
  readonly status: number;
  readonly code: string;
  readonly message: string;
  readonly errors?: Readonly<Record<string, readonly string[]>>;
}

/** Same-origin fetch that sends the CSRF header and unwraps `{ data }`. */
export interface ApiClient {
  get<T>(path: string, query?: Record<string, string | number | boolean | undefined>): Promise<T>;
  post<T>(path: string, body?: unknown): Promise<T>;
  put<T>(path: string, body?: unknown): Promise<T>;
  patch<T>(path: string, body?: unknown): Promise<T>;
  delete<T = void>(path: string): Promise<T>;
}

export interface AuthState {
  readonly user: { readonly id: number; readonly email: string; readonly name: string | null; readonly email_verified_at: string | null } | null;
  readonly loading: boolean;
  login(email: string, password: string): Promise<void>;
  register(input: { email: string; password: string; name?: string }): Promise<void>;
  logout(): Promise<void>;
  requestPasswordReset(email: string): Promise<void>;
  resetPassword(token: string, password: string): Promise<void>;
}
