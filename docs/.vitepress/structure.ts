/**
 * The page list of docs/STRUCTURE.md, as data. Both sidebars (es, en) and the
 * structure check (`npm run check`) are built from it, so the two locales stay 1:1.
 * Change STRUCTURE.md and this file together.
 */
export interface Page {
  readonly path: string;
  readonly es: string;
  readonly en: string;
}

export interface Group {
  readonly es: string;
  readonly en: string;
  readonly pages: readonly Page[];
}

export const groups: readonly Group[] = [
  {
    es: 'Primeros pasos',
    en: 'Getting started',
    pages: [
      { path: 'introduction', es: 'Introducción', en: 'Introduction' },
      { path: 'installation', es: 'Instalación', en: 'Installation' },
      { path: 'structure', es: 'Estructura de una app', en: 'Directory structure' },
      { path: 'deployment', es: 'Desplegar en SoloBrand', en: 'Deploying to SoloBrand' },
    ],
  },
  {
    es: 'Arquitectura',
    en: 'Architecture concepts',
    pages: [
      { path: 'lifecycle', es: 'Ciclo de vida de una petición', en: 'Request lifecycle' },
      { path: 'container', es: 'Contenedor y proveedores', en: 'Container and providers' },
      { path: 'configuration', es: 'Configuración', en: 'Configuration' },
    ],
  },
  {
    es: 'Lo básico',
    en: 'The basics',
    pages: [
      { path: 'routing', es: 'Rutas', en: 'Routing' },
      { path: 'validation', es: 'FormRequests y validación', en: 'FormRequests and validation' },
      { path: 'responses', es: 'Respuestas y errores', en: 'Responses and errors' },
      { path: 'storage', es: 'Archivos', en: 'File storage' },
    ],
  },
  {
    es: 'Base de datos',
    en: 'Database',
    pages: [
      { path: 'database/queries', es: 'Consultas', en: 'Queries' },
      { path: 'database/models', es: 'Modelos', en: 'Models' },
      { path: 'database/migrations', es: 'Migraciones', en: 'Migrations' },
      { path: 'database/money', es: 'Dinero', en: 'Money' },
    ],
  },
  {
    es: 'Seguridad',
    en: 'Security',
    pages: [
      { path: 'auth/index', es: 'Autenticación', en: 'Authentication' },
      { path: 'auth/sessions', es: 'Sesiones', en: 'Sessions' },
      { path: 'auth/tokens', es: 'Tokens de API y alcances', en: 'API tokens and scopes' },
      { path: 'auth/registration', es: 'Registro e inicio de sesión', en: 'Registration and login' },
      { path: 'auth/verification', es: 'Verificación de correo', en: 'Email verification' },
      { path: 'auth/password-reset', es: 'Recuperar contraseña', en: 'Password reset' },
      { path: 'authorization', es: 'Autorización', en: 'Authorization' },
      { path: 'security', es: 'CSRF, CORS, cabeceras y límites', en: 'CSRF, CORS, headers and limits' },
    ],
  },
  {
    es: 'SoloBrand',
    en: 'SoloBrand',
    pages: [
      { path: 'events-crm', es: 'Eventos y el CRM', en: 'Events and the CRM' },
      { path: 'services', es: 'Servicios de SoloBrand', en: 'SoloBrand services' },
      { path: 'owner-access', es: 'Acceso de dueños', en: 'Owner access' },
    ],
  },
  {
    es: 'Frontend',
    en: 'Frontend',
    pages: [{ path: 'frontend', es: 'Frontend (React)', en: 'Frontend (React)' }],
  },
  {
    es: 'Herramientas',
    en: 'Tooling',
    pages: [
      { path: 'generator', es: 'El generador y app.json', en: 'The generator and app.json' },
      { path: 'actions', es: 'Acciones', en: 'Actions' },
      { path: 'plugins', es: 'Plugins y temas', en: 'Plugins and themes' },
      { path: 'buyers', es: 'Compradores', en: 'Buyers' },
      { path: 'cli', es: 'CLI (sb)', en: 'CLI (sb)' },
      { path: 'mcp', es: 'MCP para IAs', en: 'MCP for AI assistants' },
      { path: 'testing', es: 'Pruebas', en: 'Testing' },
      { path: 'upgrading', es: 'Actualizar', en: 'Upgrading' },
    ],
  },
  {
    es: 'Más',
    en: 'More',
    pages: [
      { path: 'recipes', es: 'Recetas', en: 'Recipes' },
      { path: 'pitfalls', es: 'Trampas conocidas', en: 'Known pitfalls' },
    ],
  },
];

export type Lang = 'es' | 'en';

export function link(lang: Lang, path: string): string {
  return `/${lang}/${path.replace(/(^|\/)index$/, '$1')}`;
}

export function sidebar(lang: Lang) {
  return groups.map((g) => ({
    text: g[lang],
    collapsed: false,
    items: g.pages.map((p) => ({ text: p[lang], link: link(lang, p.path) })),
  }));
}
