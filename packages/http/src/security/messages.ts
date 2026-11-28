/**
 * Translation keys raised by the security middleware, in `es` and `en`.
 * The integrator registers them with `app.i18n.add(locale, securityMessages[locale])`.
 */
export const securityMessages = {
  en: {
    'security.csrf_mismatch': 'The page expired or the request did not come from this site. Reload and try again.',
    'security.csrf_origin': 'This request came from another site and was blocked.',
    'security.rate_limited': 'Too many requests. Try again in {retryAfter} seconds.',
    'security.payload_too_large': 'The request body is too large (maximum {max} bytes).',
    'security.cors_forbidden': 'This origin is not allowed to call the API.',
  },
  es: {
    'security.csrf_mismatch': 'La página expiró o la solicitud no vino de este sitio. Recarga e inténtalo de nuevo.',
    'security.csrf_origin': 'Esta solicitud vino de otro sitio y fue bloqueada.',
    'security.rate_limited': 'Demasiadas solicitudes. Inténtalo de nuevo en {retryAfter} segundos.',
    'security.payload_too_large': 'El cuerpo de la solicitud es demasiado grande (máximo {max} bytes).',
    'security.cors_forbidden': 'Este origen no tiene permiso para llamar a la API.',
  },
} as const satisfies Readonly<Record<'es' | 'en', Readonly<Record<string, string>>>>;

export type SecurityMessageKey = keyof (typeof securityMessages)['en'];
