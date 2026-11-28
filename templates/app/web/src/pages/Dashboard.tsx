/** Placeholder: replace with your app's home. */
import { useAuth } from '@solobrand/react';
import { t } from '../i18n.js';

export function Dashboard() {
  const { user } = useAuth();
  return (
    <section className="max-w-2xl">
      <h1 className="text-2xl font-semibold">
        {t('web.dashboard.title')}
        {user?.name ? `, ${user.name}` : ''}
      </h1>
      <div className="border-line bg-raised text-muted mt-6 rounded-lg border border-dashed p-8 text-center">{t('web.dashboard.empty')}</div>
    </section>
  );
}
