# Frontend pieces (F4 · generator, frontend sub-front)

`frontendPieces: PieceGenerator[]` (from `./index.ts`) turns each model with `ui !== false`
into the React module the app's Vite frontend mounts under `/app/<resource>`, built on
`@solobrand/react` and talking to the routes the backend pieces generate (`/api/<resource>`).
Every piece is pure: same `app.json`, same bytes. All files are `kind: 'generated'`,
`generator: 'react'`. `generateFrontend(spec)` runs every piece and sorts by path.

| Piece | Files (`web/src/modules/…`) |
|---|---|
| `react-api` | `<module>/api.ts`: `<Name>` (what the API returns), `<Name>Input` (what store/update accept), `<name>Api` with only the declared actions, `<module>Path` |
| `react-list` | `<module>/List<Name>Page.tsx`: the kit's `Table` (data mode) + `Pagination`, `?q` search when `searchable`, `EmptyState` only when `total === 0`, delete in an `alertdialog` (if `index`) |
| `react-show` | `<module>/Show<Name>Page.tsx`: the record in a `Card`, edit, delete (if `show`) |
| `react-form` | `<module>/<Name>Form.tsx`: `<Name>Form`, `toInput`, `Create<Name>Page` (if `store`), `Edit<Name>Page` (if `update` and `show`) |
| `react-routes` | `<module>/routes.tsx`: `<module>Module: AppModule`, every page wrapped in `RequireAuth` |
| `react-i18n` | `<module>/i18n.{es,en}.json`: title, singular, field and enum labels (one file per app locale) |
| `react` (app level) | `index.ts` (the `modules` list, byte-identical to the template's with no UI models), `messages.ts` (catalogs merged per locale), `support.ts` (the client, `t`, `translate`, `errorsOf`, `useFailure`, `useOptions`), `format.ts` (pure conversions), `i18n.{es,en}.json` (`web.crud.*`) |

`<module>` is the resource (`reservas`), the same name `AppModule.name` and the URL use.

## Fields → inputs

| Spec type | Input | Sent as |
|---|---|---|
| `string`, `uuid` / `email` / `url` / `phone` | `Input` text / email / url / tel, `minLength`/`maxLength` from `min`/`max` | string |
| `text` / `json` | `Textarea` (json in monospace, parsed before sending) | string / parsed JSON |
| `integer`, `bigint` | `Input type="number" step={1}`, `min`/`max` | integer (`/^-?\d+$/`) |
| `money` | `Input type="number" step="0.01"`, typed in **major units** (`12.50`, `12,5`) | **integer cents**, parsed from the string without float math (`19.99` → `1999`) |
| `datetime` | `Input type="datetime-local" step={1}` (local time, **seconds kept**) | UTC ISO (`toISOString`) |
| `date` | `Input type="date"` | `YYYY-MM-DD` |
| `boolean` | `Checkbox` | boolean |
| `enum:a,b` | `Select` with translated options | one of the values |
| `belongs_to` | `Select` loaded from the related index (100 rows matching a search `Input` when the related model is `searchable`; the chosen row stays listed), or a number `Input` when the related model has no `index` | integer id |

Every control is the kit's, labelled, hinted and described through its `Field` (`aria-invalid`,
`aria-describedby` to the error). `nullable` fields send `null` when empty; others are required
(a spec `default` prefills the input). Problems found in the browser and the server's 422 errors
are shown on their field; a 422 on a field the form does not show (`SHOWN` + the `form.shown`
hueco) goes to the form-level `Alert`. `translate()` translates keys (`validation.max?max=20`)
and leaves a sentence the server already translated whole.

## Guarantees (each has a test)

- **Every page requires a signed-in user.** Each route component is wrapped in `RequireAuth`
  (the layout route checks too).
- **The owner column never reaches the form or the input type.** It is in the record type
  (read-only), not in `<Name>Input`, not in `toInput`.
- **Hidden fields are write-only.** They are not in the record type, list or detail; on edit,
  leaving one empty keeps the stored value (it is not sent).
- **404 reads the same as "not yours".** `useFailure()` shows `web.crud.not_found` for any 404,
  matching the backend (another user's row is 404, never 403). **A 401** (the session ended)
  goes to `/login`, which brings the user back.
- **Only declared actions exist** in the API object, the pages and the routes.
- **One client, same origin.** Every call goes through `createApiClient('', { locale })` (base
  `''`, so its CSRF endpoint stays `/auth/csrf`; `Accept-Language` from the app locale): the
  session cookie, the CSRF header on writes, app-relative paths only.
- **One DELETE per confirmation.** The confirm button is `loading` while the request runs and
  the handler ignores a second call; the dialog is `role="alertdialog"`.
- **Names are checked before they reach code or paths (SEC-009):** the pieces go through the
  backend's `modelInfo`/`assertSafeModel`; every path must match `web/src/modules/…` without
  `..` (`UnsafePathError`).
- **No bare text.** Every literal `t('…')` key the pages use exists in the catalogs; es and en
  carry the same keys.

## Huecos

| File | Huecos |
|---|---|
| `api.ts` | `api.record` (extra columns in the type), `api.input`, `api.methods` (extra endpoints) |
| `List<Name>Page.tsx` | `list.columns` (custom `TableColumn`s), `list.row-actions`, `list.actions` (page actions) |
| `Show<Name>Page.tsx` | `show.fields`, `show.actions` |
| `<Name>Form.tsx` | `form.shown` (names of extra fields, so their 422s show on them), `form.values` (their initial values), `form.payload` (add them to the input), `form.fields` (extra inputs, JSX) |
| `routes.tsx` | `routes.extra` |

The JSON catalogs have no huecos: they are regenerated. The app's own keys go in
`lang/{es,en}.json`, and they win: the module `t` asks the app's `t` first, so a generated
label is reworded there.

## Status — TERMINADO (2026-11-28)

**Implemented:** every piece above; field kinds `string text email url phone uuid integer bigint
boolean date datetime json money enum` + belongs_to; search, pagination, empty state, delete
confirmation; es/en catalogs; app-level index, messages, support and format. The audit rows of
this sub-front (security/AUDIT-2026-11-28.md): AUD-14, 15, 17, 18, 21 fixed; the F4 parts of
AUD-16 (the client sends the app locale) and AUD-20 (kit `Field`/`Select`/`Textarea`) fixed.

**Tested:**
- `pages.test.ts` — **behaviour**: the pages generated from `fixtures/reservas.app.json` are
  written next to the template's real web files and rendered (jsdom) with the real React,
  react-router-dom and `@solobrand/react`; only `fetch` is a fake server. Money in cents, UTC
  datetimes, the empty state, past-the-last-page (AUD-14), rows gone mid-request, a 422 on an
  unshown field (AUD-15), a translated server sentence with `?` (AUD-17), double-click delete
  from the list and the detail, `alertdialog` (AUD-18), 401 → login, the shared client with
  `Accept-Language`, seconds kept on edit, related options searched and the chosen one kept
  (AUD-21), kit controls wired through `Field` (AUD-20), `lang/*.json` wins over module labels,
  404 reads as not found, every module route behind `RequireAuth`. Each fix was checked to be
  load-bearing: undoing it (13 mutations of the generator) makes its test fail.
- `frontend.test.ts`: file snapshots (`__snapshots__/reservas/**.snap`); determinism; formatting;
  `ui: false`; byte-identical empty `modules/index.ts`; imports only what `@solobrand/react`
  exports; API paths; declared actions only (kitchen-sink spec in `__fixtures__/`: every field
  type, partial actions, hidden fields, relations to `User` and to a model without index, one
  locale); owner and hidden fields; hostile names (SEC-009); huecos well formed and named;
  catalogs complete in es and en; `format.ts` run as generated (cents without float error,
  round trips, datetime-local with seconds and browser-normalized milliseconds ↔ UTC, every
  reader's problem key).
- `typecheck.test.ts`: `tsc` of the generated modules (fixture, kitchen sink, no-UI app) with the
  template's web config + `noUnusedLocals`, against the real React, router and `@solobrand/react`
  source, with `@ts-expect-error` sentinels. Paths written POSIX; runs `node tsc` (no npm), so it
  runs on Windows too.
- `engine.test.ts`: registered in the real engine, written, a JSX hueco kept on regenerate,
  `guard` flags an edit outside it. `npm run golden` passes `web` and `web:build` with them.

**Left (other fronts):**
- F5: the template's shipped copies of `web/src/modules/{support,format}.ts` and
  `i18n.{es,en}.json` predate this output (`sb generate` overwrites them; refresh them so a
  fresh `sb new` app matches byte for byte). AUD-16's template and kit parts (one locale source,
  `<html lang>`) are F5/F6's.
- Limits by design: the list and detail show a related row's id (`#3`), not its label; search
  uses the backend's `?q` (first `searchable` field only).
