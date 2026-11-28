# @solobrand/validation

Laravel-style validation rules compiled to typed schemas.

Part of the [SoloBrand framework](../../README.md). Public API: `src/contracts.ts` (frozen, see CONTRIBUTING.md).

```ts
import { createValidator, unique } from '@solobrand/validation';

const v = createValidator();
const r = await v.validate(body, {
  name: 'required|string|max:120',
  email: ['required', 'email', unique('users', 'email')],
  age: 'nullable|integer|between:13,120',
  password: 'required|string|min:8|confirmed',
}, { lookup: (sql, params) => countRows(sql, params) });

if (!r.ok) return r;          // AppError('validation_failed'), 422, errors: field → keys
r.value.data;                 // only name, email, age, password — never other keys
```

## Semantics

- **Rules**: a pipe string (`'required|email|max:255'`) or a list mixing strings and `Rule`
  objects. In a list each string is ONE rule, so `['regex:/^(a|b)$/']` may contain `|`.
- **Presence** (flags count wherever they appear in the field's rules):
  - absent field (missing key or `undefined`): `required` → `validation.required`; otherwise
    skipped and left out of `data`. With `sometimes`, an absent field is always skipped.
  - `required` also fails on `null`, blank strings and empty arrays.
  - `nullable`: `null` and blank strings pass as `null`, and the other rules are skipped.
  - without `nullable`, `null` and `''` run the rules (`''` passes `string`, fails `email`).
- **Casts**: `integer`, `numeric`, `money` turn numeric strings into numbers; `boolean` turns
  `true/false/1/0/'1'/'0'/'true'/'false'` into booleans. `data` holds the cast value.
- **Size**: `min`/`max`/`between` compare the value when the field has `integer`, `numeric` or
  `money` (in any order), count items for arrays, and code points for strings.
- **Bail**: a field stops at its first failing rule (so `unique` never queries for a value
  that is not even an email). Every failing field is reported.
- **Mass assignment**: only fields with rules enter `data`. Input keys are read as own
  properties only (`constructor`, `toString`, `__proto__` are never "present" by inheritance);
  `data` and `errors` are built with `defineProperty`, so no key can change a prototype.
  A body that is not an object (array, string, `null`) has no fields.
- **Database**: `unique:table,column[,ignoreId[,idColumn]]` and `exists:table,column` (or
  `unique()` / `exists()` objects) send `SELECT COUNT(*) FROM "t" WHERE "c" = ?` (unique) or
  `SELECT COUNT(DISTINCT "c") FROM "t" WHERE "c" IN (?, …)` (exists; a list passes only if
  every distinct value has a row — SEC-001) with the values as parameters through `ctx.lookup`. Table/column names must match
  `^[A-Za-z_][A-Za-z0-9_]{0,63}$` or the rule throws at definition time. Non-scalar values fail
  without a query. No `lookup` given → `AppError('internal', 'validation.lookup_unavailable')`.
- **Formats**: `url` is http/https only (no `javascript:`/`data:`); every format caps the
  input length before matching and uses linear-time patterns.
- **Container**: `validationTokens.validator` is the `Token<Validator>` an app provider binds
  (`app.singleton(validationTokens.validator, () => createValidator())`, with a D1 `lookup`
  passed per call); `@solobrand/http`'s `validatorToken` is meant to re-export it.
- **Bad rules** (unknown name, `max:abc`, a table name with `;`) are bugs in app code and throw
  `AppError('internal')`; they are never reported as input errors.
- `extend(name, factory)`: names are lowercase identifiers; built-ins cannot be overridden.
  Extensions belong to the validator they were registered on.

## Message keys and params

`AppError.errors` is frozen as `field → string[]`, so params travel inside the string:
`validation.max.string?max=255`, `validation.between.numeric?min=1&max=10`,
`validation.same?other=password`. Use `parseMessageKey(entry)` → `{ key, params }`, or
`translateErrors(errors, i18n.t)` to render them. `messages/es.json` and `messages/en.json`
(also exported as `messages`, `es`, `en`) hold every key with `{param}` placeholders (core's Translator style).

## Status

- **Implemented**: `createValidator()` (`validate`, `extend`); pipe/array parsing; presence
  (`required`, `nullable`, `sometimes`, plus no-op `bail`); casts; every built-in rule in the
  contract; `unique()`/`exists()` rule objects; `validationTokens.validator`;
  `formatMessageKey`, `parseMessageKey`, `translateErrors` (the `key?param=value` format is the
  accepted contract for `AppError.errors`, CONTRACT-CHANGES option 1); `messages/es.json`,
  `messages/en.json`.
- **Security**: SEC-001 (`exists` on a list over a non-unique column) fixed with
  `COUNT(DISTINCT …)`; the red-team test in `security/tests/validation/` now passes as `it`.
- **Tested** (`src/validator.test.ts`): every rule's pass/fail cases, casts, presence matrix,
  parameterized SQL and identifier injection attempts, duplicate rows in `exists` (SEC-001),
  `__proto__`/`constructor` keys, inherited keys, non-object bodies, nested objects against
  typed rules, 5 MB strings and a ReDoS-shaped email, message key round-trips, the token,
  es/en key and placeholder parity, JSON files equal to the exported objects, rendering with
  core's `createTranslator`.
- **Left to other fronts**: F1 http makes `validatorToken` the same symbol as
  `validationTokens.validator` (today it is a separate `token('validation.validator')`, so a
  binding on one is not seen through the other); F1 core documents the `key?param=value`
  format in the comment of `AppErrorShape.errors`; F6 react renders with `translateErrors`.
- **Not in this version**: nested/wildcard fields (`address.city`, `items.*`), conditional
  rules (`required_if`, `required_with`), `file`/`image` rules, quoted values with commas in
  `in:`. Not in the frozen contract; candidates for a later version.

TERMINADO 2026-11-28
