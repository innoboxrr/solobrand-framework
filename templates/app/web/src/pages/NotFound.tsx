import { Link } from 'react-router-dom';
import { t } from '../i18n.js';

export function NotFound() {
  return (
    <main className="grid min-h-screen place-items-center p-8 text-center">
      <div>
        <p className="text-muted">{t('web.not_found')}</p>
        <Link to="/" className="text-brand mt-4 inline-block">
          {t('web.nav.dashboard')}
        </Link>
      </div>
    </main>
  );
}
