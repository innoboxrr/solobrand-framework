/** Default texts for the keys the kernel renders. An app's own translations win. */
import type { Application } from '@solobrand/core';
import { messages as validationMessages } from '@solobrand/validation';
import { securityMessages } from '../security/index.js';

export const httpMessages: Readonly<Record<'es' | 'en', Readonly<Record<string, string>>>> = {
  es: {
    'errors.not_found': 'No encontramos lo que buscas.',
    'errors.method_not_allowed': 'Este método no está permitido aquí.',
    'errors.forbidden': 'No tienes permiso para hacer esto.',
    'errors.unauthenticated': 'Necesitas iniciar sesión.',
    'errors.validation_failed': 'Revisa los datos enviados.',
    'errors.payload_too_large': 'El contenido enviado es demasiado grande.',
    'errors.invalid_json': 'El cuerpo no es un objeto JSON válido.',
    'errors.invalid_body': 'No pudimos leer el contenido enviado.',
    'errors.unsupported_media_type': 'Tipo de contenido no soportado.',
    'errors.rate_limited': 'Demasiadas solicitudes. Intenta más tarde.',
    'errors.csrf_mismatch': 'La sesión expiró. Recarga la página.',
    'errors.internal': 'Algo salió mal. Inténtalo de nuevo.',
  },
  en: {
    'errors.not_found': 'We could not find what you are looking for.',
    'errors.method_not_allowed': 'This method is not allowed here.',
    'errors.forbidden': 'You are not allowed to do this.',
    'errors.unauthenticated': 'You need to sign in.',
    'errors.validation_failed': 'Please check the data you sent.',
    'errors.payload_too_large': 'The content you sent is too large.',
    'errors.invalid_json': 'The body is not a valid JSON object.',
    'errors.invalid_body': 'We could not read the content you sent.',
    'errors.unsupported_media_type': 'Unsupported content type.',
    'errors.rate_limited': 'Too many requests. Try again later.',
    'errors.csrf_mismatch': 'Your session expired. Reload the page.',
    'errors.internal': 'Something went wrong. Please try again.',
  },
};

type Catalog = Readonly<Record<'es' | 'en', Readonly<Record<string, string>>>>;

/**
 * Adds the defaults (kernel, validation, security) for keys the app has not
 * translated. A key is missing when it translates to itself — or, for `es`,
 * to the app's `en` text (core falls back to `en`).
 */
export function registerHttpMessages(app: Application): void {
  const catalogs: Catalog[] = [httpMessages, validationMessages as Catalog, securityMessages];
  const en = app.i18n.withLocale('en');
  const es = app.i18n.withLocale('es');
  const missingEs: Record<string, string> = {};
  const missingEn: Record<string, string> = {};
  for (const catalog of catalogs) {
    for (const [key, text] of Object.entries(catalog.en)) if (en.t(key) === key) missingEn[key] = text;
    for (const [key, text] of Object.entries(catalog.es)) {
      const current = es.t(key);
      if (current === key || current === en.t(key)) missingEs[key] = text;
    }
  }
  if (Object.keys(missingEs).length > 0) app.i18n.add('es', missingEs);
  if (Object.keys(missingEn).length > 0) app.i18n.add('en', missingEn);
}
