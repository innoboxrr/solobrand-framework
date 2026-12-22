/** Translation keys the API-token sub-front emits, in es and en. */
export const tokenMessages = {
  es: {
    'auth.tokens.name_required': 'El token necesita un nombre.',
    'auth.tokens.name_too_long': 'El nombre del token es demasiado largo.',
    'auth.tokens.scope_undeclared': 'El permiso «{scope}» no está declarado en la configuración.',
    'auth.tokens.scope_invalid': 'Los permisos del token no son válidos.',
    'auth.tokens.ttl_invalid': 'La vigencia del token debe ser un número entero de días entre 1 y 3650.',
    'auth.tokens.user_not_found': 'El usuario no existe.',
    'auth.tokens.unauthenticated': 'Falta un token de acceso válido.',
    'auth.tokens.missing_scope': 'El token no tiene el permiso «{scope}».',
    'auth.tokens.route_needs_scope': 'Una llave sólo entra en rutas que piden un alcance; ésta es del panel y pide iniciar sesión.',
  },
  en: {
    'auth.tokens.name_required': 'The token needs a name.',
    'auth.tokens.name_too_long': 'The token name is too long.',
    'auth.tokens.scope_undeclared': 'The scope "{scope}" is not declared in the configuration.',
    'auth.tokens.scope_invalid': 'The token scopes are not valid.',
    'auth.tokens.ttl_invalid': 'The token lifetime must be a whole number of days between 1 and 3650.',
    'auth.tokens.user_not_found': 'The user does not exist.',
    'auth.tokens.unauthenticated': 'A valid access token is required.',
    'auth.tokens.missing_scope': 'The token lacks the "{scope}" scope.',
    'auth.tokens.route_needs_scope': 'A key only enters routes that ask for a scope; this one is the panel\'s and needs a session.',
  },
} as const satisfies Record<'es' | 'en', Record<string, string>>;

export type TokenMessageKey = keyof (typeof tokenMessages)['en'];
