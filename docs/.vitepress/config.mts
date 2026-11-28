import { defineConfig, type DefaultTheme } from 'vitepress';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { groups, sidebar } from './structure';

const docsDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const missingEn = new Set(
  groups.flatMap((g) => g.pages.map((p) => p.path)).filter((p) => !existsSync(join(docsDir, 'en', `${p}.md`))),
);
/** `./../testing`, `/en/auth/`, `../auth/tokens#scopes` → `testing`, `auth/index`, `auth/tokens`. */
function normalize(url: string): string {
  const path = url.replace(/[?#].*$/, '').replace(/\.(md|html)$/, '').replace(/^\/en\//, '');
  const clean = path.split('/').filter((s) => s !== '' && s !== '.' && s !== '..').join('/');
  return path.endsWith('/') || clean === 'auth' ? `${clean}/index`.replace(/^\//, '') : clean;
}

const repo = 'https://github.com/innoboxrr/solobrand-framework';

// The site lives at the domain root unless DOCS_BASE says otherwise (e.g. "/solobrand-framework/"
// for GitHub Pages). The deploy target is not decided yet: CI only builds.
const base = process.env.DOCS_BASE ?? '/';

const esSearch: DefaultTheme.LocalSearchOptions['translations'] = {
  button: { buttonText: 'Buscar', buttonAriaLabel: 'Buscar' },
  modal: {
    displayDetails: 'Mostrar detalles',
    resetButtonTitle: 'Borrar búsqueda',
    backButtonTitle: 'Cerrar',
    noResultsText: 'Sin resultados para',
    footer: { selectText: 'elegir', navigateText: 'moverse', closeText: 'cerrar' },
  },
};

export default defineConfig({
  title: 'SoloBrand',
  description: 'The full-stack framework for apps on the edge — Laravel ergonomics on Cloudflare Workers.',
  base,
  cleanUrls: true,
  lastUpdated: true,
  // Repo-internal files that are not pages.
  srcExclude: ['**/README.md', 'STRUCTURE.md'],
  // The en locale is written by another console in parallel: an en page may link to an en page
  // that does not exist yet. Only links to STRUCTURE.md pages still missing in en are ignored; every
  // es page exists, so a dead link in es (or to a page outside STRUCTURE.md) still fails the build.
  ignoreDeadLinks: [(url: string) => missingEn.has(normalize(url))],
  head: [
    ['link', { rel: 'icon', type: 'image/svg+xml', href: `${base}favicon.svg` }],
    ['meta', { name: 'theme-color', content: '#4f46e5' }],
  ],
  // Static files live with the theme so docs/ root stays pages only.
  vite: { publicDir: '.vitepress/public' },
  markdown: {
    lineNumbers: false,
    theme: { light: 'github-light', dark: 'github-dark' },
  },
  themeConfig: {
    logo: '/favicon.svg',
    siteTitle: 'SoloBrand',
    socialLinks: [{ icon: 'github', link: repo }],
    search: {
      provider: 'local',
      options: { locales: { es: { translations: esSearch } } },
    },
  },
  locales: {
    es: {
      label: 'Español',
      lang: 'es',
      link: '/es/',
      description: 'El framework full-stack para apps en el edge: la ergonomía de Laravel sobre Cloudflare Workers.',
      themeConfig: {
        nav: [
          { text: 'Guía', link: '/es/introduction', activeMatch: '^/es/(?!index)' },
          { text: 'Instalación', link: '/es/installation' },
          { text: 'CLI', link: '/es/cli' },
          { text: 'Repositorio', link: repo },
        ],
        sidebar: { '/es/': sidebar('es') },
        outline: { level: [2, 3], label: 'En esta página' },
        editLink: { pattern: `${repo}/edit/main/docs/:path`, text: 'Editar esta página en GitHub' },
        docFooter: { prev: 'Anterior', next: 'Siguiente' },
        lastUpdated: { text: 'Actualizado' },
        darkModeSwitchLabel: 'Apariencia',
        lightModeSwitchTitle: 'Cambiar a modo claro',
        darkModeSwitchTitle: 'Cambiar a modo oscuro',
        sidebarMenuLabel: 'Menú',
        returnToTopLabel: 'Volver arriba',
        langMenuLabel: 'Idioma',
        notFound: {
          title: 'PÁGINA NO ENCONTRADA',
          quote: 'Esta ruta no existe (todavía).',
          linkLabel: 'Ir al inicio',
          linkText: 'Volver al inicio',
        },
        footer: { message: 'Licencia MIT.', copyright: 'SoloBrand Framework' },
      },
    },
    en: {
      label: 'English',
      lang: 'en',
      link: '/en/',
      themeConfig: {
        nav: [
          { text: 'Guide', link: '/en/introduction', activeMatch: '^/en/(?!index)' },
          { text: 'Installation', link: '/en/installation' },
          { text: 'CLI', link: '/en/cli' },
          { text: 'Repository', link: repo },
        ],
        sidebar: { '/en/': sidebar('en') },
        outline: { level: [2, 3] },
        editLink: { pattern: `${repo}/edit/main/docs/:path`, text: 'Edit this page on GitHub' },
        footer: { message: 'MIT License.', copyright: 'SoloBrand Framework' },
      },
    },
  },
});
