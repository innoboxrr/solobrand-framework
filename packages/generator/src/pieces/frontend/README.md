# Frontend pieces (F4 · generator, frontend sub-front)

`frontendPieces: PieceGenerator[]` (from `./index.ts`) turns each model with `ui !== false`
into the React module the app's Vite frontend mounts under `/app/<resource>`, built on
`@solobrand/react` and talking to the routes the backend pieces generate (`/api/<resource>`).
Every piece is pure: same `app.json`, same bytes. All files are `kind: 'generated'`,
`generator: 'react'`. `generateFrontend(spec)` runs every piece and sorts by path.

| Piece | Files (`web/src/modules/…`) |
|---|---|
| `react-api` | `<module>/api.ts`: `<Name>` (what the API returns), `<Name>Input` (what store/update accept), `<name>Api` with only the declared actions, `<module>Path` |
| `react-list` | `<module>/List<Name>Page.tsx`: paginated `Table`, `?q` search when `searchable`, `EmptyState`, delete with a `Modal` (if `index`) |
| `react-show` | `<module>/Show<Name>Page.tsx`: the record in a `Card`, edit, delete (if `show`) |
| `react-form` | `<module>/<Name>Form.tsx`: `<Name>Form`, `toInput`, `Create<Name>Page` (if `store`), `Edit<Name>Page` (if `update` and `show`) |
| `react-routes` | `<module>/routes.tsx`: `<module>Module: AppModule`, every page wrapped in `RequireAuth` |
| `react-i18n` | `<module>/i18n.{es,en}.json`: title, singular, field and enum labels (one file per app locale) |
| `react` (app level) | `index.ts` (the `modules` list, byte-identical to the template's with no UI models), `messages.ts` (catalogs merged per locale), `support.ts` (client, `t`, `getPage`, `errorsOf`, `useOptions`), `format.ts` (pure conversions), `i18n.{es,en}.json` (`web.crud.*`) |

`<module>` is the resource (`reservas`), the same name `AppModule.name` and the URL use.

## Fields → inputs

| Spec type | Input | Sent as |
|---|---|---|
| `string`, `uuid` / `email` / `url` / `phone` | `Input` text / email / url / tel, `minLength`/`maxLength` from `min`/`max` | string |
| `text` / `json` | `<textarea>` (json in monospace, parsed before sending) | string / parsed JSON |
| `integer`, `bigint` | `Input type="number" step={1}`, `min`/`max` | integer (`/^-?\d+$/`) |
| `money` | `Input type="number" step="0.01"`, typed in **major units** (`12.50`, `12,5`) | **integer cents**, parsed from the string without float math (`19.99` → `1999`) |
| `datetime` | `Input type="datetime-local"` (local time) | UTC ISO (`toISOString`) |
| `date` | `Input type="date"` | `YYYY-MM-DD` |
| `boolean` | checkbox | boolean |
| `enum:a,b` | `<select>` with translated options | one of the values |
| `belongs_to` | `<select>` loaded from the related index (first 100 rows, label = its first `searchable` or text field), or a number input when the related model has no `index` | integer id |

`nullable` fields send `null` when empty; others are required (a spec `default` prefills the
input). Problems found in the browser and the server's 422 errors are shown per field as
translation keys (`translate()` understands `validation.max?max=20`).

## Guarantees (each has a test)

- **Every page requires a signed-in user.** Each route component is wrapped in `RequireAuth`
  (the layout route checks too).
- **The owner column never reaches the form or the input type.** It is in the record type
  (read-only), not in `<Name>Input`, not in `toInput`.
- **Hidden fields are write-only.** They are not in the record type, list or detail; on edit,
  leaving one empty keeps the stored value (it is not sent).
- **404 reads the same as "not yours".** `failure()` shows `web.crud.not_found` for any 404,
  matching the backend (another user's row is 404, never 403).
- **Only declared actions exist** in the API object, the pages and the routes.
- **Same origin only.** The client is `createApiClient()` (base `''`, so its CSRF endpoint stays
  `/auth/csrf`); `getPage` uses `credentials: 'same-origin'` and only app-relative paths.
- **Names are checked before they reach code or paths (SEC-009):** the pieces go through the
  backend's `modelInfo`/`assertSafeModel`; every path must match `web/src/modules/…` without
  `..` (`UnsafePathError`).
- **No bare text.** Every literal `t('…')` key the pages use exists in the catalogs; es and en
  carry the same keys.

## Huecos

| File | Huecos |
|---|---|
| `api.ts` | `api.record` (extra columns in the type), `api.input`, `api.methods` (extra endpoints) |
| `List<Name>Page.tsx` | `list.columns` (custom columns), `list.actions` (page actions), `list.row-actions` |
| `Show<Name>Page.tsx` | `show.fields`, `show.actions` |
| `<Name>Form.tsx` | `form.values` (initial values of extra fields), `form.fields` (extra inputs, JSX), `form.payload` (add them to the input) |
| `routes.tsx` | `routes.extra` |

The JSON catalogs have no huecos: they are regenerated. The app's own keys go in
`lang/{es,en}.json` — the module `t` falls back to the app's `t` for any key it does not have.

## Kit props the modules use (what F6's kit must accept)

`typecheck.test.ts` compiles the generated modules (real React and react-router-dom types, F6's real client and `RequireAuth`, the template's `web/src/i18n.ts`,
`modules/types.ts` and web `tsconfig.json`, plus `noUnusedLocals`) against kit declarations with
exactly these props:

- `Button`: `children`, `type?: 'button' | 'submit' | 'reset'`, `variant?: 'primary' | 'secondary' | 'danger'`, `disabled?`, `onClick?: () => void`
- `Input`: `label`, `name`, `type?`, `value: string`, `onChange(e: ChangeEvent<HTMLInputElement>)`, `error?: string | undefined`, `required?`, `min?`, `max?`, `step?: number | string`, `minLength?`, `maxLength?`, `inputMode?`
- `Card`, `Table`, `Badge`: `children` (`Table` wraps the generated `<thead>`/`<tbody>`)
- `Modal`: `open`, `title`, `onClose`, `children`
- `EmptyState`: `title`, `description?`, `action?: ReactNode`
- `RequireAuth`: `children`; `createApiClient(base?)`

## Status

**Implemented:** every piece above; field kinds `string text email url phone uuid integer bigint
boolean date datetime json money enum` + belongs_to; search, pagination, empty state, delete
confirmation; es/en catalogs; app-level index, messages, support and format.

**Tested** (`frontend.test.ts`, `typecheck.test.ts`, `engine.test.ts`): file snapshots of everything
generated from `fixtures/reservas.app.json` (`__snapshots__/reservas/**.snap`); determinism;
formatting; `ui: false`; byte-identical empty `modules/index.ts`; RequireAuth on every route;
kit-only imports; API paths; declared actions only (a kitchen-sink spec in `__fixtures__/`
with every field type, partial actions, hidden fields, relations to `User` and to a model
without index, one locale); owner and hidden fields; hostile names; huecos well formed and
named; catalogs complete in es and en; `format.ts` **run as generated** (cents without float
error, round trips, datetime-local ↔ UTC, every reader's problem key); `tsc` of the generated
modules for the fixture, the kitchen sink and an app without UI, with `@ts-expect-error`
sentinels; through the real engine: registered, written, a JSX hueco kept on regenerate, and
`guard` flags an edit outside it.

**Left / known limits:**
- The kit (`Button`, `Input`, `Card`, `Table`, `Modal`, `EmptyState`, `Badge`) is not exported by
  `@solobrand/react` yet; the props above are the proposal (CONTRACT-CHANGES.md).
- Lists use `getPage` (plain same-origin `fetch`) because F6's client returns only `data` and
  drops `meta`. Accepted in CONTRACT-CHANGES.md but not implemented yet (2026-11-28,
  `packages/react/src/api/client.ts` still unwraps on `'data' in json`); switch to `api.get` when it lands.
- The tests run on Windows too: `typecheck.test.ts` spawns `node tsc` (no npm) and writes paths
  into the stubs with forward slashes.
- Menu labels: the template's `AppLayout` translates `AppModule.label` with the app's `t`,
  which does not read `modules/messages.ts`, so the menu shows the key until F5 merges it
  (CONTRACT-CHANGES.md). Inside the modules every text is translated.
- The modules make their own client (not AuthProvider's): it fetches its CSRF token before its
  first write, and if the session changed since (logout and login again) the write gets 419 and
  F6's client refreshes the token and retries once.
- belongs_to selects load the first 100 related rows; the list and detail show the related id
  (`#3`), not its label.
- Search uses the first `searchable` field only (the backend's `?q`).
