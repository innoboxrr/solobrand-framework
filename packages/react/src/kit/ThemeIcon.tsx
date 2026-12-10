/**
 * The light/dark switch's icon: a sun while the page is light, a moon while it is dark. It follows
 * `data-theme` on <html> (the one switch the apps' `toggleTheme` flips), so the app keeps its own
 * button and handler:
 *
 *   <button type="button" onClick={toggleTheme} aria-label={t('web.theme.toggle')}>
 *     <ThemeIcon />
 *   </button>
 */
import { useSyncExternalStore, type SVGProps } from 'react';
import { MoonIcon, SunIcon } from './icons.js';

export type PageTheme = 'light' | 'dark';

function read(): PageTheme {
  return document.documentElement.dataset['theme'] === 'dark' ? 'dark' : 'light';
}

function subscribe(onChange: () => void): () => void {
  const observer = new MutationObserver(onChange);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => observer.disconnect();
}

/** The page's theme (`data-theme` on <html>), re-rendering when it changes. 'light' on the server. */
export function usePageTheme(): PageTheme {
  return useSyncExternalStore(subscribe, read, () => 'light');
}

export function ThemeIcon(props: SVGProps<SVGSVGElement>): JSX.Element {
  return usePageTheme() === 'dark' ? <MoonIcon data-theme-icon="dark" {...props} /> : <SunIcon data-theme-icon="light" {...props} />;
}
