import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import { useI18n } from '../i18n/index.js';

/**
 * Every text the kit itself shows (button labels for screen readers, "No results", …) is a
 * translation key with `es` and `en`. Apps can hand their own translator (`Translator.t` from
 * @solobrand/core fits) to `KitProvider`; keys it does not know fall back to these. Without a
 * KitProvider the kit follows the package's `I18nProvider` (locale and extra messages).
 */
export const kitMessages = {
  en: {
    'kit.loading': 'Loading…',
    'kit.close': 'Close',
    'kit.dismiss': 'Dismiss',
    'kit.table.empty': 'No results.',
    'kit.table.loading': 'Loading rows…',
    'kit.table.sortBy': 'Sort by {column}',
    'kit.pagination.label': 'Pagination',
    'kit.pagination.previous': 'Previous page',
    'kit.pagination.next': 'Next page',
    'kit.pagination.page': 'Page {page}',
    'kit.toast.region': 'Notifications',
    'kit.shell.navigation': 'Main navigation',
    'kit.shell.openMenu': 'Open menu',
    'kit.shell.closeMenu': 'Close menu',
    'kit.shell.skip': 'Skip to content',
  },
  es: {
    'kit.loading': 'Cargando…',
    'kit.close': 'Cerrar',
    'kit.dismiss': 'Descartar',
    'kit.table.empty': 'Sin resultados.',
    'kit.table.loading': 'Cargando filas…',
    'kit.table.sortBy': 'Ordenar por {column}',
    'kit.pagination.label': 'Paginación',
    'kit.pagination.previous': 'Página anterior',
    'kit.pagination.next': 'Página siguiente',
    'kit.pagination.page': 'Página {page}',
    'kit.toast.region': 'Notificaciones',
    'kit.shell.navigation': 'Navegación principal',
    'kit.shell.openMenu': 'Abrir menú',
    'kit.shell.closeMenu': 'Cerrar menú',
    'kit.shell.skip': 'Saltar al contenido',
  },
} as const satisfies Record<'en' | 'es', Record<string, string>>;

export type KitMessageKey = keyof (typeof kitMessages)['en'];
export type KitParams = Readonly<Record<string, string | number>>;
export type KitTranslate = (key: KitMessageKey, params?: KitParams) => string;

export interface KitProviderProps {
  /** 'es' | 'en'; anything else falls back to 'en'. Default 'en'. */
  readonly locale?: string;
  /** The app's translator. When it returns the key itself (unknown key), the kit's text is used. */
  readonly t?: (key: string, params?: KitParams) => string;
  readonly children?: ReactNode;
}

interface KitContextValue {
  readonly locale: string;
  readonly t?: ((key: string, params?: KitParams) => string) | undefined;
}

const KitContext = createContext<KitContextValue | null>(null);

export function KitProvider({ locale = 'en', t, children }: KitProviderProps): JSX.Element {
  const value = useMemo<KitContextValue>(() => ({ locale, t }), [locale, t]);
  return <KitContext.Provider value={value}>{children}</KitContext.Provider>;
}

export function interpolate(text: string, params?: KitParams): string {
  if (!params) return text;
  return text.replace(/\{(\w+)\}/g, (whole, name: string) => (name in params ? String(params[name]) : whole));
}

/** Resolves a kit key for a locale without React (useful in tests and non-React code). */
export function kitText(locale: string, key: KitMessageKey, params?: KitParams): string {
  const table = locale === 'es' || locale.startsWith('es-') ? kitMessages.es : kitMessages.en;
  return interpolate(table[key], params);
}

export function useKitText(): KitTranslate {
  // KitProvider wins; otherwise follow the package's I18nProvider (its locale and catalog).
  const kit = useContext(KitContext);
  const i18n = useI18n();
  const { locale, t } = kit ?? { locale: i18n.locale, t: i18n.t };
  return useCallback<KitTranslate>(
    (key, params) => {
      if (t) {
        const own = t(key, params);
        if (own !== key && own.length > 0) return own;
      }
      return kitText(locale, key, params);
    },
    [locale, t],
  );
}
