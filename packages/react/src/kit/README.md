# @solobrand/react — component kit

Accessible, minimal components themed only by CSS variables. Light and dark come from the
same tokens (`light-dark()`), follow the OS by default, and `data-theme="light|dark"` on
`<html>` (or any subtree) forces one. Components hard-code no colors: a test fails if one does.

```ts
import '@solobrand/react/styles/theme.css'; // tokens
import '@solobrand/react/styles/kit.css';   // component styles (@layer components)
import { Button, Field, Input, Table } from '@solobrand/react';
```

**Tailwind v4** (optional): after the two files above, `@import '@solobrand/react/styles/tailwind.css';`
maps the tokens to utilities (`bg-surface`, `text-fg-muted`, `bg-primary`, `text-primary-fg`,
`border-border`, `rounded-sb-md`, `shadow-sb-md`…) and makes `dark:` follow the same rule as the
tokens. Because the kit lives in `@layer components`, a utility in `className` always wins.

**Re-brand**: override tokens after `theme.css`:

```css
:root { --sb-primary: light-dark(oklch(0.55 0.2 150), oklch(0.72 0.16 150)); }
```

**Texts**: every text the kit shows itself (screen-reader labels, "No results") is a key with
`es` and `en` (`kitMessages`). Pick the locale, or hand in the app's translator — keys it does
not know fall back to the kit's. Without a `KitProvider` the kit follows the package's
`I18nProvider` (its locale and `messages`), so apps get it for free:

```tsx
<KitProvider locale="es" t={(key, params) => i18n.t(key, params)}>…</KitProvider>
```

## Components

### Button
```tsx
<Button>Save</Button>
<Button variant="secondary" size="sm">Cancel</Button>   // primary | secondary | ghost | danger; sm | md | lg
<Button variant="danger" loading>Deleting</Button>      // aria-busy, keeps focus, ignores clicks/submits
<Button variant="ghost" aria-label="Settings" leadingIcon={<GearIcon />} />
<Button type="submit" fullWidth>Sign in</Button>
```
`type` defaults to `"button"` (no accidental submits). Forwards its ref.

### Field, Input, Textarea, Select, Checkbox
```tsx
<Field label="Email" hint="We never share it" error={errors.email?.[0]} required>
  <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
</Field>
<Field label="Bio"><Textarea rows={3} /></Field>
<Field label="Plan" required>
  <Select placeholder="Choose…" options={[{ value: 'free', label: 'Free' }, { value: 'pro', label: 'Pro' }]} />
</Field>
<Checkbox label="Accept the terms" error={errors.terms?.[0]} />
<Checkbox label="Select all" checked={all} indeterminate={some} onChange={toggleAll} />
```
`Field` gives the control its id (the `<label for>`), `aria-describedby` = hint + error ids,
`aria-invalid` when there is an error, and passes `required` / `disabled` down. Inside a Field
the Field's id always wins (set it with `<Field htmlFor="…">`), so the label can't come unlinked.
Outside a Field, `invalid` marks a control invalid. Shorthand (what generated modules use):
`<Input label="Email" name="email" value={v} onChange={…} error={errors.email} />` builds its own
Field; Textarea and Select take `label` / `hint` / `error` too. `hideLabel` keeps the label for screen readers only.

### Card
```tsx
<Card title="Invoices" description="Last 30 days" actions={<Button size="sm">New</Button>} footer={<Button>Save</Button>}>
  …
</Card>
<Card title="Users" flush><Table … /></Card>
```
With a `title` it is a `<section>` labelled by its heading (`headingLevel`, default 2).

### Table
```tsx
const columns: TableColumn<User>[] = [
  { key: 'name', header: 'Name', cell: (u) => u.name, sortable: true, rowHeader: true },
  { key: 'email', header: 'Email', cell: (u) => u.email, sortable: true, headerSlot: <FilterMenu /> },
  { key: 'actions', header: '', label: 'Actions', cell: (u) => <Button size="sm" variant="ghost">Edit</Button>, align: 'end' },
];
<Table caption="Users" columns={columns} rows={page.data} rowKey={(u) => u.id}
       sort={sort} onSortChange={setSort} loading={loading} empty={<EmptyState title="No users yet" />} />
```
Markup mode (what generated modules emit): `<Table caption="…"><thead>…</thead><tbody>…</tbody></Table>`
gives your own rows the same styling, scroll region and `aria-busy` (`loading`).

Sorting is controlled (sort in your query): sortable headers are buttons, `<th aria-sort>`, and
`onSortChange` gets the next sort (same column flips, new column starts `asc`). Loading with no
rows shows a status row; loading with rows keeps them dimmed and sets `aria-busy`. With a
`caption` the scroll wrapper is a named, keyboard-focusable region (wide tables scroll sideways
on phones).

### Pagination
```tsx
<Pagination page={page.meta.page} pageCount={page.meta.lastPage} onPageChange={setPage} />
```
`<nav>` with a label, `aria-current="page"`, prev/next disabled at the ends, gaps (`…`) kept
out of the accessibility tree. Renders nothing for one page. `pageItems()` is exported.

### Modal
```tsx
<Modal open={open} onClose={() => setOpen(false)} title="Delete project" description="This cannot be undone."
       role="alertdialog" initialFocus={cancelRef}
       footer={<><Button variant="secondary" ref={cancelRef} onClick={close}>Cancel</Button><Button variant="danger">Delete</Button></>} />
```
Portal on `body`, `aria-modal`, labelled by the title, described by `description`. Focus moves
in (first field, or `initialFocus`), Tab/Shift+Tab stay inside, Esc closes, backdrop closes
(`closeOnBackdrop={false}` to stop it), focus returns to the opener, the page behind does not
scroll (nested modals too). Sizes `sm | md | lg`.

### Tabs
```tsx
<Tabs label="Settings" items={[
  { id: 'profile', label: 'Profile', content: <ProfileForm /> },
  { id: 'billing', label: 'Billing', content: <Billing />, disabled: !isOwner },
]} />
```
WAI-ARIA tabs: roving tabindex, ←/→ (wrapping), Home/End, disabled tabs skipped. Controlled
(`value` + `onChange`) or not (`defaultValue`).

### Toast
```tsx
<ToastProvider placement="bottom-end">…</ToastProvider>
const toast = useToast();
toast.show({ title: 'Saved', tone: 'success' });
toast.show({ title: 'Could not save', description: err.message, tone: 'danger', duration: 0 });
```
A labelled polite live region; danger toasts are `role="alert"`. Hover or focus pauses the
timer, Esc or the × dismisses, `duration: 0` keeps it, `max` (default 5) drops the oldest.

### AppShell
```tsx
<AppShell brand={<Logo />} topbar={<UserMenu />} sidebarFooter={<ThemeToggle />}
          sidebar={<><NavLink to="/">Dashboard</NavLink><NavLink to="/users">Users</NavLink></>}>
  <Outlet />
</AppShell>
```
Fixed sidebar + sticky topbar + `<main>`, plus a "skip to content" link. Under 768px the sidebar
is a drawer: the menu button has `aria-expanded`/`aria-controls`, and Esc, the backdrop or
following a link closes it. Mark the current link with `aria-current="page"` (react-router's
`NavLink` does it). Drawer state can be controlled (`sidebarOpen` + `onSidebarOpenChange`).

### Alert, Badge, EmptyState, Spinner
```tsx
<Alert tone="danger" title="Payment failed" onDismiss={hide}>Update your card.</Alert>  // danger/warning → role=alert, else status
<Badge tone="success" dot>Active</Badge>                                                // neutral|primary|success|warning|danger|info
<EmptyState icon={<FolderIcon />} title="No projects yet" description="Create one to start." action={<Button>Create</Button>} />
<Spinner />                 // role=status with a translated "Loading…"
<Spinner decorative />      // visual only, aria-hidden
```

## Status — TERMINADO (2026-11-28)

**Implemented**: Button, Spinner, Field, Input, Textarea, Select, Checkbox, Card, Badge, Alert,
EmptyState, Table, Pagination, Modal, Tabs, Toast (+ `useToast`), AppShell, `KitProvider` /
`useKitText` (es + en), `styles/theme.css` (tokens, light/dark via `light-dark()`,
`prefers-color-scheme` + `data-theme`, reduced motion), `styles/kit.css`, `styles/tailwind.css`
(v4 `@theme inline` + `dark:` variant). Everything exported from `src/kit/index.ts`.

**Tested** (vitest + @testing-library/react + jsdom, 86 tests, 100 % lines of `src/kit`): roles,
names, labels, `aria-describedby` / `aria-invalid` wiring, aria-sort, aria-current,
aria-expanded, keyboard (Tabs arrows/Home/End, Modal focus trap + Esc + focus restore, toast
Esc, drawer Esc), loading/empty states, timers, es/en key parity, app-translator fallback; and
the theme: every `var(--sb-*)` used is declared, every color token has light and dark values,
no hard-coded colors in components or in kit.css. Visually checked light, dark and 390px.

**Integrated**: `src/index.ts` re-exports the kit; the props F4 frontend proposed (CONTRACT-CHANGES,
«segunda tanda», accepted) are all supported — `Input { label, name, error?, … }`, `Table` wrapping
generated `<thead>/<tbody>`, `Modal { open, title, onClose, children }`, `EmptyState`, `Card`,
`Badge`, `Button { variant: 'primary' | 'secondary' | 'danger' }`. `npm run golden`: step `web` PASS
(the run still stops at the backend `typecheck` of generated tests, blamed on the generator).

**Left**: the template still imports
Tailwind 3 — it should add the two CSS imports (F5). Not done: Combobox/Menu/Dropdown, Radio
group, Switch, Tooltip, DatePicker; Toast placement is fixed per provider; no automated
contrast check (tokens were picked for ≥ 4.5:1 on text pairs by eye, not measured).
