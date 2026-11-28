import { defineConfig, type DefaultTheme } from 'vitepress';
import { sidebar } from './structure';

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
  // The en locale is written by another console; until it lands, links into it are expected to dangle.
  ignoreDeadLinks: [/^\/en\//],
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
