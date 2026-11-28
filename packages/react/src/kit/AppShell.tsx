import { useEffect, useId, useState, type MouseEvent, type ReactNode } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';
import { MenuIcon } from './icons.js';

export interface AppShellProps {
  /** Logo / app name, shown in the sidebar and the topbar. */
  readonly brand?: ReactNode;
  /** Navigation links (wrapped in a labelled <nav>). Mark the current one with aria-current="page". */
  readonly sidebar: ReactNode;
  /** Bottom of the sidebar (user menu, theme toggle…). */
  readonly sidebarFooter?: ReactNode;
  /** Right side of the topbar. */
  readonly topbar?: ReactNode;
  readonly children?: ReactNode;
  /** Accessible name of the nav; defaults to the `kit.shell.navigation` key. */
  readonly navigationLabel?: string;
  /** Mobile drawer state (controlled). */
  readonly sidebarOpen?: boolean;
  readonly onSidebarOpenChange?: (open: boolean) => void;
  readonly className?: string;
}

/**
 * Layout: fixed sidebar + topbar + main. Below 768px the sidebar becomes a drawer opened by
 * the menu button (aria-expanded / aria-controls), closed by Esc, the backdrop or following a link.
 * Includes a "skip to content" link.
 */
export function AppShell({
  brand,
  sidebar,
  sidebarFooter,
  topbar,
  children,
  navigationLabel,
  sidebarOpen,
  onSidebarOpenChange,
  className,
}: AppShellProps): JSX.Element {
  const t = useKitText();
  const id = useId();
  const sidebarId = `sb-shell-${id}-sidebar`;
  const mainId = `sb-shell-${id}-main`;
  const [inner, setInner] = useState(false);
  const open = sidebarOpen ?? inner;
  const setOpen = (next: boolean): void => {
    if (sidebarOpen === undefined) setInner(next);
    onSidebarOpenChange?.(next);
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        if (sidebarOpen === undefined) setInner(false);
        onSidebarOpenChange?.(false);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, sidebarOpen, onSidebarOpenChange]);

  const onNavClick = (event: MouseEvent<HTMLElement>): void => {
    if (open && event.target instanceof Element && event.target.closest('a')) setOpen(false);
  };

  return (
    <div className={cx('sb-shell', className)} data-sidebar-open={open || undefined}>
      <a className="sb-shell__skip" href={`#${mainId}`}>
        {t('kit.shell.skip')}
      </a>
      <aside id={sidebarId} className="sb-shell__sidebar">
        {brand !== undefined && <div className="sb-shell__brand">{brand}</div>}
        <nav aria-label={navigationLabel ?? t('kit.shell.navigation')} className="sb-nav" onClick={onNavClick}>
          {sidebar}
        </nav>
        {sidebarFooter !== undefined && <div className="sb-shell__sidebar-footer">{sidebarFooter}</div>}
      </aside>
      {open && <div className="sb-shell__backdrop" aria-hidden="true" onClick={() => setOpen(false)} />}
      <div className="sb-shell__frame">
        <header className="sb-shell__topbar">
          <button
            type="button"
            className="sb-icon-btn sb-shell__menu"
            aria-expanded={open}
            aria-controls={sidebarId}
            aria-label={open ? t('kit.shell.closeMenu') : t('kit.shell.openMenu')}
            onClick={() => setOpen(!open)}
          >
            <MenuIcon />
          </button>
          {brand !== undefined && <div className="sb-shell__topbar-brand">{brand}</div>}
          <div className="sb-shell__topbar-end">{topbar}</div>
        </header>
        <main id={mainId} tabIndex={-1} className="sb-shell__main">
          {children}
        </main>
      </div>
    </div>
  );
}
