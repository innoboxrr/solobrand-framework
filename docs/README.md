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
