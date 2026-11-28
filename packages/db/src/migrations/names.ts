import { AppError } from '@solobrand/core';
import type { Migration } from '../contracts.js';

export const MIGRATION_NAME = /^\d{4}_\d{2}_\d{2}_\d{6}_[a-z0-9]+(?:_[a-z0-9]+)*$/;

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

/**
 * `migrationName(new Date('2026-11-27T10:30:00Z'), 'Create reservas')`
 * → `2026_11_27_103000_create_reservas`. UTC, so two machines agree on the order.
 */
export function migrationName(date: Date, slug: string): string {
  const clean = slug
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (clean === '') throw new AppError('invalid_state', 'db.migrations.invalid_slug', { params: { slug } });
  if (Number.isNaN(date.getTime())) throw new AppError('invalid_state', 'db.migrations.invalid_name', { params: { name: String(date) } });
  const stamp = `${pad(date.getUTCFullYear(), 4)}_${pad(date.getUTCMonth() + 1)}_${pad(date.getUTCDate())}_${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}`;
  return `${stamp}_${clean}`;
}

/** Sorted by name (the name starts with the timestamp). Refuses malformed and duplicate names. */
export function sortMigrations<M extends Migration>(migrations: readonly M[]): M[] {
  const seen = new Set<string>();
  for (const m of migrations) {
    if (!MIGRATION_NAME.test(m.name)) throw new AppError('invalid_state', 'db.migrations.invalid_name', { params: { name: m.name } });
    if (seen.has(m.name)) throw new AppError('invalid_state', 'db.migrations.duplicate_name', { params: { name: m.name } });
    seen.add(m.name);
  }
  return [...migrations].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}
