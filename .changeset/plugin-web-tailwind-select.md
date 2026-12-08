---
"@solobrand/cli": patch
"@solobrand/react": patch
---

P24-131: `sb make:plugin` / `sb make:theme` create `web/index.tsx` (ready for JSX). The template's `web/tailwind.config.ts` scans `plugins/*/web` and `themes/*/web`, so a class used only by a plugin's screen is no longer dropped from the CSS; codemod 0.1.27 adds both globs to an app's config when it lists `'./src/**/*.{ts,tsx}'` and scans neither (any other config is left alone, with a log line). The kit's `Input`, `Textarea` and `Select` take `hideLabel` (the label stays for screen readers); a `Select` with no label, `aria-label` or `aria-labelledby` is named by its placeholder instead of nothing.
