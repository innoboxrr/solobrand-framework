# Documentación (F7)

The SoloBrand Framework documentation site: [VitePress](https://vitepress.dev) 1.6.4, Spanish
(`docs/es/**`, F7 docs) and English (`docs/en/**`, written by another console), 1:1 by
[`STRUCTURE.md`](./STRUCTURE.md).

```bash
cd docs
npm ci
npm run dev      # http://localhost:5173
npm run check    # es ↔ en follow STRUCTURE.md (errors: missing es page, page outside the list)
npm run build    # → docs/.vitepress/dist
```

`docs/` is **not** a workspace of the framework: it has its own `package.json` and
`package-lock.json`, so the docs never slow `npm run build` / `npm test` at the root.
CI: `.github/workflows/docs.yml` (check + build, uploads the site as an artifact; build only,
the deploy target is not decided — set `DOCS_BASE` if it ends up under a sub-path).

| Where | What |
|---|---|
| `index.md` | Language picker (`/`) |
| `es/**`, `en/**` | Pages, one file per path in `STRUCTURE.md` |
| `.vitepress/config.mts` | Site config: locales, nav, search, edit links |
| `.vitepress/structure.ts` | The page list as data → both sidebars and `npm run check` |
| `.vitepress/theme/` | Default theme + brand colors |
| `.vitepress/public/` | Static files (favicon) |

## Writing rules

See the top of `STRUCTURE.md`. In short: accurate APIs from the frozen contracts, the badge
`<Badge type="warning" text="en construcción" />` on anything not implemented yet, the same `##`
headings in the same order in both locales, relative locale-local links.

## Status

**Implemented**
- VitePress 1.6.4 site: language picker at `/`, `es` and `en` locales with the switch landing on
  the same page, sidebar per section generated from `.vitepress/structure.ts`, local search (with
  Spanish labels), dark mode, copy button on every code block, edit-on-GitHub links, last-updated
  dates, brand colors, not-found page in Spanish.
- `STRUCTURE.md`: 33 pages with their `##` headings, shared with the `en` console.
- **All 33 Spanish pages** (`docs/es/**`), written against the frozen contracts and the code on
  `main` on 2026-11-28: getting started, architecture, the basics (every validation rule), database
  (queries, models, migrations, money), authentication (sessions, API tokens with scopes,
  registration, verification, password reset), authorization, security, files, events and CRM,
  SoloBrand services, React frontend, generator and `app.json`, CLI (every command in the contract),
  MCP, testing, upgrading, recipes, known pitfalls.
- `npm run check` (es ↔ en against the structure) and `.github/workflows/docs.yml` (check + build,
  site uploaded as an artifact).

**Tested** — `npm run check` (0 errors) and `npm run build` (0 dead links in `es`) pass locally;
pages checked in a browser (light/dark, language switch, search).

**Marked «en construcción» on the pages** (not implemented on `main` today): `@solobrand/platform`
(CRM events, services, mail), `@solobrand/storage`, `@solobrand/react` (only types), `@solobrand/mcp`
(only tool names), every `sb` command except the `build`/`deploy` modules (no `bin` yet), money
formatting helpers, a few validation rules (nested/wildcard fields, `required_if`, `file`/`image`).
Open security findings SEC-011/012/013 are explained in «Trampas conocidas».

**Left**
- Deploy target for the site (CI builds only; `DOCS_BASE` is ready for a sub-path host).
- Dead links inside `en` pages to `en` pages not written yet are tolerated until the `en` locale is
  complete (`ignoreDeadLinks` in `config.mts` computes the missing ones; it empties by itself).
- Re-check the «en construcción» badges as platform, storage, react, mcp and cli land.
- Upgrade guides (none yet: no released version).
