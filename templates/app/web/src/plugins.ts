/**
 * The plugins' web halves (plugins/<id>/web, composed by `sb generate` into plugins.generated.ts).
 * Every one's texts are registered; only the ACTIVE ones (GET /api/plugins/active) add routes and
 * menu entries, so a plugin the app's managers turned off disappears from the panel.
 * The host contract hands `WebPluginEntry` and `webModules` to plugins (host/plugins.ts).
 */
import type { ReactElement } from 'react';
import { registerMessages } from './i18n.js';
import { webPlugins } from './plugins.generated.js';

/** A menu entry of the panel: where it goes and the translation key of its label. */
export interface PanelNavEntry {
  readonly to: string;
  readonly labelKey: string;
  /** What a richer app reads (group, icon, roles…); this one ignores it. */
  readonly [extra: string]: unknown;
}

/** What a plugin's `web/index.ts(x)` exports by default. */
export interface WebPluginEntry {
  /** Routes inside `/app` (relative paths). */
  readonly panelRoutes?: readonly ReactElement[];
  /** Routes outside the panel (absolute paths). */
  readonly publicRoutes?: readonly ReactElement[];
  readonly panelNav?: readonly PanelNavEntry[];
  /** Extension points this app does not draw (site sections, header tools…): accepted and ignored. */
  readonly [slot: string]: unknown;
}

export interface WebModule extends WebPluginEntry {
  readonly id: string;
}

for (const p of webPlugins) if (p.messages !== undefined) registerMessages(p.messages);

const modules: WebModule[] = [];

/** Registers the active plugins' web halves, once, before the first render (main.tsx). */
export function registerWebPlugins(active: readonly string[]): void {
  if (modules.length > 0) return;
  const on = new Set(active);
  for (const p of webPlugins) if (on.has(p.id) && typeof p.entry === 'object' && p.entry !== null) modules.push({ ...(p.entry as WebPluginEntry), id: p.id });
}

/** The registered (active) plugins' web halves. */
export function webModules(): readonly WebModule[] {
  return modules;
}

export const panelRoutes = (): readonly ReactElement[] => modules.flatMap((m) => m.panelRoutes ?? []);
export const publicRoutes = (): readonly ReactElement[] => modules.flatMap((m) => m.publicRoutes ?? []);
export const panelNav = (): readonly PanelNavEntry[] => modules.flatMap((m) => m.panelNav ?? []);

/** The active plugins, as the server says; none when it cannot be asked (the panel still renders). */
export async function fetchActivePlugins(): Promise<string[]> {
  if ((webPlugins as readonly unknown[]).length === 0) return [];
  try {
    const res = await fetch('/api/plugins/active', { credentials: 'same-origin', headers: { accept: 'application/json' } });
    if (!res.ok) return [];
    const body = (await res.json()) as { data?: { ids?: unknown } };
    const ids = body.data?.ids;
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}
