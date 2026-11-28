/**
 * Light/dark: follows the system until the user picks one (remembered per browser).
 * ONE switch for the whole page: `data-theme` on <html>, the attribute the @solobrand/react kit
 * reads (its tokens resolve through `color-scheme`), the app's --app-* tokens and Tailwind's
 * `dark:` variant (tailwind.config.ts).
 */
const KEY = 'sb-theme';

export type Theme = 'light' | 'dark';

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch {
    return null;
  }
}

export function currentTheme(): Theme {
  return stored() ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

export function applyTheme(): void {
  document.documentElement.dataset['theme'] = currentTheme();
}

export function toggleTheme(): void {
  const next: Theme = document.documentElement.dataset['theme'] === 'dark' ? 'light' : 'dark';
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Private mode: the choice lasts for this page only.
  }
  document.documentElement.dataset['theme'] = next;
}
