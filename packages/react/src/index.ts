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

/**
 * Same-origin fetch that sends the CSRF header and unwraps `{ data }`. A body that also
 * carries `meta` (paginated index: `{ data, meta }`) is returned whole, so pagination survives.
 */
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

// ── F6 implementation (client + auth screens) ──────────────────────────
export { createApiClient, ApiClientError, isApiError, codeForStatus, CSRF_HEADER, unwrap } from './api/client.js';
export { installErrorReporting, reportError, CLIENT_ERRORS_PATH, type ClientErrorKind, type ClientErrorPayload, type ErrorReportingOptions } from './errors/reporting.js';
export type { ApiClientOptions, ApiErrorCode, SoloApiClient } from './api/client.js';
export { AuthProvider, useAuth } from './auth/AuthProvider.js';
export type { AuthContextValue, AuthProviderProps, AuthUser } from './auth/AuthProvider.js';
export { LoginPage, RegisterPage, ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from './auth/pages.js';
export type { AuthPaths, LoginPageProps, RegisterPageProps, VerifyEmailPageProps } from './auth/pages.js';
export { RequireAuth, GuestOnly, safeRedirect, intendedPath } from './routing/index.js';
export type { RequireAuthProps, GuestOnlyProps } from './routing/index.js';
export { I18nProvider, useT, useI18n, detectLocale, createT, interpolate, LOCALES, DEFAULT_LOCALE, messages } from './i18n/index.js';
export type { Locale, Translate, TranslateParams, Catalog, I18nProviderProps, MessageKey } from './i18n/index.js';

// ── the component kit (other F6 sub-front) ─────────────────────────────
export * from './kit/index.js';
export { ChargedIn, Converted, loadCurrencies, resetCurrencies, useCurrencies, type CurrenciesView } from './currency/index.js';
export { Assistant, type AssistantProps } from './assistant/Assistant.js';
export { useAssistant, type AssistantAsk, type AssistantLine, type AssistantState, type UseAssistantOptions } from './assistant/useAssistant.js';
export { Automations, type AutomationsProps } from './automations/Automations.js';
export {
  useAutomations,
  useAutomationsAccess,
  type AutomationActionOption,
  type AutomationAnswer,
  type AutomationCondition,
  type AutomationDraft,
  type AutomationItem,
  type AutomationReview,
  type AutomationRunItem,
  type AutomationsData,
  type AutomationsState,
  type AutomationTrigger,
  type AutomationValue,
} from './automations/useAutomations.js';
