// @vitest-environment jsdom
/** AUD-16: the template's locale store (templates/app/web/src/i18n.ts) is the page's one locale. */
import { describe, expect, it, vi } from 'vitest';
import { currentLocale, detectLocale, setLocale, subscribeLocale, t } from '../../../templates/app/web/src/i18n.js';

describe('templates/app/web/src/i18n.ts', () => {
  it('starts from the browser languages (first one we have), else es', () => {
    expect(detectLocale(['fr-FR', 'en-US'])).toBe('en');
    expect(detectLocale(['es-MX'])).toBe('es');
    expect(detectLocale(['de'])).toBe('es');
  });

  it('<html lang> follows it from the start and on every change; listeners hear it; t reads it', () => {
    expect(document.documentElement.lang).toBe(currentLocale());
    const heard = vi.fn();
    const stop = subscribeLocale(heard);
    const other = currentLocale() === 'es' ? 'en' : 'es';
    setLocale(other);
    expect(currentLocale()).toBe(other);
    expect(document.documentElement.lang).toBe(other);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(t('web.nav.logout')).toBe(other === 'en' ? 'Log out' : 'Cerrar sesión');
    // Remembered for the next visit.
    expect(localStorage.getItem('sb-locale')).toBe(other);
    expect(detectLocale(['xx'])).toBe(other);
    stop();
    setLocale(other === 'es' ? 'en' : 'es');
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
