---
"@solobrand/react": patch
---

`ThemeIcon` (and `SunIcon`, `MoonIcon`, `usePageTheme`): the light/dark switch shows a sun while the page is light and a moon while it is dark, following `data-theme` on `<html>`, so an app keeps its own button and `toggleTheme`. The template's panel uses it instead of `◐`.
