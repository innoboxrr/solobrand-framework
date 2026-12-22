import { Alert, Assistant, Badge, ThemeIcon, useAuth, useAutomationsAccess } from '@solobrand/react';
import { useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { t } from '../i18n.js';
import { modules } from '../modules/index.js';
import { panelNav } from '../plugins.js';
import { toggleTheme } from '../theme.js';

const link = ({ isActive }: { isActive: boolean }): string =>
  `block rounded-md px-3 py-2 text-sm ${isActive ? 'bg-brand/10 text-brand font-medium' : 'text-muted hover:text-ink'}`;

export function AppLayout() {
  const { user, logout, client } = useAuth();
  // The link is there for who manages the app, once there is something to automate.
  const automations = useAutomationsAccess(client, useLocation().pathname);
  // A sign-out the server did not confirm keeps the user signed in: say so instead of
  // pretending (the session may still be alive on this computer).
  const [logoutFailed, setLogoutFailed] = useState(false);
  const signOut = (): void => {
    setLogoutFailed(false);
    logout().catch(() => setLogoutFailed(true));
  };
  return (
    <div className="min-h-screen md:flex">
      <aside className="border-line bg-raised border-b md:w-60 md:border-b-0 md:border-r">
        <div className="px-4 py-4 text-lg font-semibold">{t('app.name')}</div>
        <nav className="space-y-1 px-2 pb-4">
          <NavLink to="/app" end className={link}>
            {t('web.nav.dashboard')}
          </NavLink>
          {modules
            .filter((m) => m.hidden !== true)
            .map((m) => (
              <NavLink key={m.name} to={`/app/${m.name}`} className={link}>
                {t(m.label)}
              </NavLink>
            ))}
          {panelNav().map((entry) => (
            <NavLink key={entry.to} to={entry.to} className={link}>
              {t(entry.labelKey)}
            </NavLink>
          ))}
          {automations.enabled && (
            <NavLink to="/app/automations" className={link}>
              {t('web.nav.automations')} {automations.waiting > 0 && <Badge tone="warning">{automations.waiting}</Badge>}
            </NavLink>
          )}
        </nav>
      </aside>
      <div className="flex-1">
        <header className="border-line flex items-center justify-end gap-3 border-b px-4 py-3 text-sm">
          <span className="text-muted">{user?.email}</span>
          <button type="button" className="text-muted hover:text-ink" onClick={toggleTheme} aria-label={t('web.theme.toggle')}>
            <ThemeIcon />
          </button>
          <button type="button" className="text-muted hover:text-ink" onClick={signOut}>
            {t('web.nav.logout')}
          </button>
        </header>
        {logoutFailed && (
          <Alert tone="danger" className="m-4" onDismiss={() => setLogoutFailed(false)}>
            {t('web.nav.logout_failed')}
          </Alert>
        )}
        <main className="p-4 md:p-8">
          <Outlet />
        </main>
      </div>
      {/* Nothing until the app's owner turns it on (app/routes/solobrand.ts). */}
      <Assistant client={client} />
    </div>
  );
}
