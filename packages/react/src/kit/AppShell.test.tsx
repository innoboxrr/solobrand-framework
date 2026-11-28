// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppShell, KitProvider } from './index.js';

afterEach(cleanup);

const nav = (
  <ul>
    <li>
      <a href="#/" aria-current="page">
        Dashboard
      </a>
    </li>
    <li>
      <a href="#/users">Users</a>
    </li>
    <li>
      <span>Section</span>
    </li>
  </ul>
);

describe('AppShell', () => {
  it('landmarks: labelled nav, banner, main, and a skip link to main', () => {
    render(
      <AppShell brand="Acme" sidebar={nav} topbar={<button type="button">Profile</button>} sidebarFooter={<span>v1</span>}>
        <h1>Home</h1>
      </AppShell>,
    );
    expect(screen.getByRole('navigation', { name: 'Main navigation' })).toBeTruthy();
    expect(screen.getByRole('banner')).toBeTruthy();
    const main = screen.getByRole('main');
    const skip = screen.getByRole('link', { name: 'Skip to content' });
    expect(skip.getAttribute('href')).toBe(`#${main.id}`);
    expect(main.getAttribute('tabindex')).toBe('-1');
    expect(screen.getByRole('button', { name: 'Profile' })).toBeTruthy();
    expect(screen.getByText('v1')).toBeTruthy();
    expect(screen.getAllByText('Acme')).toHaveLength(2);
  });

  it('menu button toggles the drawer with aria-expanded / aria-controls', () => {
    const { container } = render(<AppShell sidebar={nav}>x</AppShell>);
    const shell = container.firstElementChild as HTMLElement;
    const button = screen.getByRole('button', { name: 'Open menu' });
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(button.getAttribute('aria-controls') ?? '')?.tagName).toBe('ASIDE');
    fireEvent.click(button);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe('Close menu');
    expect(shell.hasAttribute('data-sidebar-open')).toBe(true);
    fireEvent.click(button);
    expect(shell.hasAttribute('data-sidebar-open')).toBe(false);
  });

  it('Esc, the backdrop and following a link close the drawer; other clicks do not', () => {
    const { container } = render(<AppShell sidebar={nav}>x</AppShell>);
    const shell = container.firstElementChild as HTMLElement;
    const button = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(button);
    fireEvent.keyDown(document, { key: 'Enter' });
    expect(shell.hasAttribute('data-sidebar-open')).toBe(true);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(shell.hasAttribute('data-sidebar-open')).toBe(false);
    fireEvent.click(button);
    fireEvent.click(container.querySelector('.sb-shell__backdrop') as Element);
    expect(shell.hasAttribute('data-sidebar-open')).toBe(false);
    fireEvent.click(button);
    fireEvent.click(screen.getByText('Section'));
    expect(shell.hasAttribute('data-sidebar-open')).toBe(true);
    fireEvent.click(screen.getByRole('link', { name: 'Users' }));
    expect(shell.hasAttribute('data-sidebar-open')).toBe(false);
  });

  it('controlled drawer reports changes; labels translate', () => {
    const onChange = vi.fn();
    render(
      <KitProvider locale="es">
        <AppShell sidebar={nav} sidebarOpen onSidebarOpenChange={onChange} navigationLabel="Menú">
          x
        </AppShell>
      </KitProvider>,
    );
    expect(screen.getByRole('navigation', { name: 'Menú' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Saltar al contenido' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cerrar menú' }));
    expect(onChange).toHaveBeenLastCalledWith(false);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onChange).toHaveBeenCalledTimes(2);
    // Still open: the parent owns the state.
    expect(screen.getByRole('button', { name: 'Cerrar menú' }).getAttribute('aria-expanded')).toBe('true');
  });
});
