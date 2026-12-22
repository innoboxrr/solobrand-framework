/**
 * Routes of the frontend. The account screens come from @solobrand/react;
 * the generated modules mount under /app/<name>. This file is yours.
 */
import { AuthProvider, Automations, ForgotPasswordPage, I18nProvider, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, useAuth, VerifyEmailPage } from '@solobrand/react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useLocale } from './i18n.js';
import { AppLayout } from './layouts/AppLayout.js';
import { modules } from './modules/index.js';
import { Dashboard } from './pages/Dashboard.js';
import { NotFound } from './pages/NotFound.js';
import { panelRoutes, publicRoutes } from './plugins.js';

function AutomationsPage() {
  const { client } = useAuth();
  return <Automations client={client} />;
}

export function App() {
  // One locale for the kit's screens, the app's `t`, Accept-Language and <html lang> (src/i18n.ts).
  const locale = useLocale();
  return (
    <I18nProvider locale={locale}>
      <AuthProvider>
        {/* A new locale re-renders every page (they read `t` from src/i18n.ts); the session stays. */}
        <BrowserRouter key={locale}>
          <Routes>
            <Route path="/" element={<Navigate to="/app" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            {/* The auth e-mails link to these two paths. */}
            <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
            <Route path="/auth/verify-email" element={<VerifyEmailPage />} />
            <Route
              path="/app"
              element={
                <RequireAuth>
                  <AppLayout />
                </RequireAuth>
              }
            >
              <Route index element={<Dashboard />} />
              {/* «When this happens, do that»: for who manages the app (app/automations.ts). */}
              <Route path="automations" element={<AutomationsPage />} />
              {modules.flatMap((m) =>
                m.routes.map((r) => <Route key={`${m.name}/${r.path}`} path={r.path === '' ? m.name : `${m.name}/${r.path}`} element={<r.component />} />),
              )}
              {/* The active plugins' panel pages (web/src/plugins.ts). */}
              {panelRoutes()}
            </Route>
            {publicRoutes()}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </I18nProvider>
  );
}
