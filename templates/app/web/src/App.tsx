/**
 * Routes of the frontend. The account screens come from @solobrand/react;
 * the generated modules mount under /app/<name>. This file is yours.
 */
import { AuthProvider, ForgotPasswordPage, LoginPage, RegisterPage, RequireAuth, ResetPasswordPage, VerifyEmailPage } from '@solobrand/react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppLayout } from './layouts/AppLayout.js';
import { modules } from './modules/index.js';
import { Dashboard } from './pages/Dashboard.js';
import { NotFound } from './pages/NotFound.js';

export function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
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
            {modules.flatMap((m) =>
              m.routes.map((r) => <Route key={`${m.name}/${r.path}`} path={r.path === '' ? m.name : `${m.name}/${r.path}`} element={<r.component />} />),
            )}
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
