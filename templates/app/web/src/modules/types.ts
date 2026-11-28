/**
 * What a generated module hands the app: its routes and its menu entry.
 * `sb generate` writes one module per model with `ui: true` under
 * `modules/<name>/` and lists them in `modules/index.ts`.
 */
import type { ComponentType } from 'react';

export interface AppModule {
  /** kebab-case, unique: `reservas`. */
  readonly name: string;
  /** Translation key of the menu label. */
  readonly label: string;
  /** Routes under `/app/<name>`: `''` is the list, `':id'` a record… */
  readonly routes: readonly { readonly path: string; readonly component: ComponentType }[];
  /** Hide from the menu (still routable). */
  readonly hidden?: boolean;
}
