/** The package's texts (the app's own lang/ wins: register this provider before the app's). */
export const buyersMessages: Readonly<Record<'es' | 'en', Readonly<Record<string, string>>>> = {
  en: {
    'buyers.signed_out': 'Sign in to continue.',
    'buyers.email_invalid': 'Type a valid e-mail address.',
    'buyers.name_invalid': 'Type your name (up to 120 characters).',
    'buyers.phone_invalid': 'Type a phone number with its country code (e.g. +5215512345678).',
    'buyers.unavailable': 'Signing in is not available right now. Try again in a moment.',
    'buyers.foreign_origin': 'This request did not come from this site.',
  },
  es: {
    'buyers.signed_out': 'Inicia sesión para continuar.',
    'buyers.email_invalid': 'Escribe un correo válido.',
    'buyers.name_invalid': 'Escribe tu nombre (hasta 120 caracteres).',
    'buyers.phone_invalid': 'Escribe un teléfono con su lada (p. ej. +5215512345678).',
    'buyers.unavailable': 'Por ahora no se puede iniciar sesión. Inténtalo en un momento.',
    'buyers.foreign_origin': 'Esta solicitud no vino de este sitio.',
  },
};
