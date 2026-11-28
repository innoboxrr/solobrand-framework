# Changesets

Every PR that changes what a user of `@solobrand/*` sees adds a changeset:

```bash
npx changeset
```

Pick the bump (`patch` / `minor` / `major`) and write one or two lines **for the person
upgrading**: what changed and what they must do. If they must change code, say so and ship a
codemod (see `codemods/README.md`). The text goes verbatim into each package's `CHANGELOG.md`.

All `@solobrand/*` packages are one **fixed** group: a changeset for any of them moves all of
them to the same version, so an app only ever has to know one framework version (like
`laravel/framework`). Internal refactors, tests and docs-only changes need no changeset.

Policy and the release flow: see [`RELEASING.md`](../RELEASING.md).
