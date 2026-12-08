---
'@solobrand/auth': patch
'@solobrand/cli': patch
---

The framework's password default is now **at least 8 characters, any password**:
`passwords.minLength` defaults to 8 (still never below 8) and `passwords.rejectCommon` to `false`.
Each app raises it in its own `config/auth.ts` (e.g. `passwords: { minLength: 12, rejectCommon: true }`);
every path that sets a password (owner setup, invitation, register, reset, change) follows that
config, and the pages show the server's message with the app's own `minLength`.

- `sb new` writes `passwords: { minLength: 8, rejectCommon: false }`.
- `sb upgrade` (codemod 0.1.24): a `config/auth.ts` that still has exactly the old defaults
  (`minLength: 12, rejectCommon: true`, as `sb new` and the 0.1.20 codemod wrote them) moves to
  8 / `false`. Any other value is the app's own choice and is left as it is. To keep the old policy,
  write it back after the upgrade.
- `sb upgrade` on an app already at the target whose `.solobrand/manifest.json` says an older
  version regenerates it with the new `sb`: an `sb` of 0.1.20 or older regenerated apps with models
  with its own old generator and left `app/plugins.generated.ts` and the manifest stale. After an
  upgrade started from 0.1.20 or older, run `npx sb upgrade` once more (the codemod says so).
