# Security findings

Red-team findings against `main`. Each one has a **failing test** in `security/tests/**`, kept
as `it.fails('SEC-nnn: …')` so the suite stays green while the finding is open. When the
owning front fixes it, that test starts *passing*, which makes `it.fails` **fail** — the fixer
then turns `it.fails` into `it` and marks the finding **Fixed** here. The red team never edits
another front's code.

Severity: **Critical** (remote compromise / cross-user data with no preconditions) ·
**High** (cross-user data or auth bypass with a realistic precondition) · **Medium**
(weakens a defense the threat model relies on; exploitable through likely hueco code) ·
**Low** (defense in depth, unlikely precondition) · **Info**.

| ID | Severity | Owner | Status | Title |
|---|---|---|---|---|
| SEC-001 | Medium | F1 validation | Open | `exists` on a list passes with a missing value when the column is not unique |
| SEC-002 | Low | F1 core | Open | `deepMerge` assigns `__proto__`: merged object inherits attacker keys |
| SEC-003 | Medium | F1 core | Open | Logger writes secrets verbatim (no default redaction) |

---

## SEC-001 — `exists` on a list passes with a missing value when the column is not unique

- **Severity**: Medium · **Threat**: T-IN-8 (API3/API1 adjacent) · **Owner**: F1 validation
- **Where**: `packages/validation/src/rules.ts:377-379`
  ```ts
  const sql = `SELECT COUNT(*) FROM ${t} WHERE ${c} IN (?, ?, …)`;
  return count >= values.length ? OK : fail('validation.exists');
  ```
- **Attack**: `exists:posts,user_id` (or any non-unique column: `tag`, `category`, `owner_id`)
  with `[1, 999]`. Two rows have `user_id = 1`, so `COUNT(*) = 2 ≥ 2` and the rule passes
  although `999` does not exist. A hueco that trusts the validated list (e.g. links rows,
  grants access to the listed ids, or charges per id) acts on an id that was never checked.
- **Test**: `security/tests/validation/injection-redos.test.ts` →
  `SEC-001: a missing value in a list fails on a NON-unique column too` (real SQLite).
- **Fix**: count distinct matches:
  `SELECT COUNT(DISTINCT ${c}) FROM ${t} WHERE ${c} IN (…)` and keep `=== values.length`
  (values are already de-duplicated). Note: SQLite compares `1` and `'1'` differently by
  column affinity; de-duplicate after `lookupValue` normalization, as today.

## SEC-002 — `deepMerge` assigns `__proto__`: merged object inherits attacker keys

- **Severity**: Low (config is developer input today) · **Threat**: T-IN-5, T-SE-4 · **Owner**: F1 core
- **Where**: `packages/core/src/config.ts:32`
  ```ts
  for (const [k, v] of Object.entries(override)) out[k] = deepMerge(base[k], v);
  ```
- **Attack**: `JSON.parse('{"__proto__":{"isAdmin":true}}')` has an *own* `__proto__` key.
  `out['__proto__'] = {...}` runs the setter, so the result's prototype becomes attacker data:
  `merged.isAdmin === true` while `Object.keys(merged)` is `[]`. The global prototype is not
  polluted, but zod (and any `obj.flag` check) reads inherited properties, so a config section
  — or any other caller of the **exported** `deepMerge` with request/JSON data (settings,
  per-user preferences, `app.json` overrides) — sees keys that no own-property check shows.
- **Test**: `security/tests/core/prototype-pollution.test.ts` →
  `SEC-002: the merged object does not inherit attacker keys through __proto__`.
- **Fix**: skip `__proto__`, `constructor` and `prototype` keys (or write with
  `Object.defineProperty(out, k, { value, enumerable: true, writable: true, configurable: true })`
  as `@solobrand/validation` already does), and read `base[k]` only if own.

## SEC-003 — Logger writes secrets verbatim (no default redaction)

- **Severity**: Medium · **Threat**: T-SE-1 (ASVS 7.1.1, 7.1.2, 8.3.4) · **Owner**: F1 core
- **Where**: `packages/core/src/logger.ts:57`
  ```ts
  const line = serialize({ ...base, ...context, level, message, time: … });
  ```
- **Attack**: AI-written hueco code routinely logs what it handles:
  `logger.info('store', { input })`, `logger.error('fail', { headers: Object.fromEntries(ctx.request.headers) })`.
  Passwords, `Authorization: Bearer sb_…`, the session cookie and `SOLOBRAND_APP_TOKEN` land in
  Workers logs / Logpush, readable by anyone with log access and retained long after rotation.
- **Test**: `security/tests/core/logging.test.ts` → `SEC-003: a <kind> in the context is redacted by default`
  (password, password_confirmation, authorization, cookie, token, api_key, `*_TOKEN`).
- **Fix**: in `serialize`, replace the value of any key matching (case-insensitive)
  `/^(password.*|.*_?token|.*secret.*|authorization|cookie|set-cookie|api[-_]?key|x-csrf-token)$/`
  with `'[REDACTED]'` at any depth; also redact `Bearer \S+` inside strings. Expose the pattern
  in `LoggerOptions.redact` (extendable, not disable-able by default).

---

## Reviewed, no finding (so nobody re-reviews it)

- **http security** (`csrf`, `cors`, `secureHeaders`, `rateLimit`, `bodyLimit`) @ `1b1d25a`:
  origin + Sec-Fetch-Site + constant-time token; exact CORS allowlist; CSP injection checked at
  boot; stream-counted body limit; encoded rate-limit keys. *Info*: a CORS origin like
  `https://*.example.com` is accepted but matched literally (never a wildcard) — harmless, but
  `cors()` could refuse it at boot so the developer notices.
- **auth crypto / passwords** @ `77adcde`, `6c4833c`: ≥ 32-byte tokens, SHA-256 at rest,
  no-early-exit compare, PBKDF2 capped (tampered iterations cannot DoS), 1024-char cap,
  `fakeVerify` for unknown users.
- **auth tokens** @ `af511ed`: header-only bearer, id+hash lookup with dummy compare, revocation,
  expiry fail-closed, scopes re-filtered against config, owner-only revoke.
- **validation** @ `dfb0b25`: own-property reads, `defineProperty` writes, only ruled fields
  returned, identifiers allowlisted and quoted, values bound, linear regexes with length caps.
  Only SEC-001.

## Cross-front risks to watch (not findings yet)

- **T-BR-3**: `csrf()` exempts any well-formed `Authorization: Bearer …`. The combined `auth`
  middleware (sessions sub-front) must then authenticate by the token **only** — never fall
  back to the session cookie when the bearer is invalid. Test is `it.todo` in
  `tests/http/csrf.test.ts` until the middleware lands.
- **T-AU-12**: `unique:users,email` is case-sensitive in SQLite; accounts must normalize email
  before register/lookup/reset, or `Ana@x.com` and `ana@x.com` become two accounts.
- **T-SE-2**: when the kernel lands, `security` will check that 500s never include
  `error.message`/stack (core's `internalError` puts a developer sentence in `message`).
