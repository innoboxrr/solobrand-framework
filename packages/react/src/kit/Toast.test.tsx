// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider, useToast, type ToastApi, type ToastOptions } from './index.js';

let api: ToastApi | undefined;
function Grab(): null {
  api = useToast();
  return null;
}
const show = (o: ToastOptions): string => {
  let id = '';
  act(() => {
    id = (api as ToastApi).show(o);
  });
  return id;
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  api = undefined;
});

describe('Toast', () => {
  it('a polite, labelled region; info toasts are status, danger toasts are alert', () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    const region = screen.getByRole('region', { name: 'Notifications' });
    expect(region.getAttribute('aria-live')).toBe('polite');
    show({ title: 'Saved', description: 'All good', tone: 'success' });
    show({ title: 'Failed', tone: 'danger' });
    expect(screen.getByRole('status').textContent).toContain('Saved');
    expect(screen.getByRole('alert').textContent).toContain('Failed');
  });

  it('goes away after its duration; 0 keeps it', () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    show({ title: 'Brief', duration: 1000 });
    show({ title: 'Sticky', duration: 0 });
    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(screen.getByText('Brief')).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(screen.queryByText('Brief')).toBeNull();
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(screen.getByText('Sticky')).toBeTruthy();
  });

  it('hover and focus pause the timer', () => {
    render(
      <ToastProvider>
        <Grab />
      </ToastProvider>,
    );
    show({ title: 'Read me', duration: 1000 });
    const toast = screen.getByRole('status');
    fireEvent.mouseEnter(toast);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Read me')).toBeTruthy();
    fireEvent.mouseLeave(toast);
    fireEvent.focus(toast);
    act(() => {
      vi.advanceTimersByTime(5000);
    });
    expect(screen.getByText('Read me')).toBeTruthy();
    fireEvent.blur(toast);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByText('Read me')).toBeNull();
  });

  it('dismiss button (labelled), Esc, dismiss(id) and clear()', () => {
    render(
      <ToastProvider placement="top-center">
        <Grab />
      </ToastProvider>,
    );
    show({ title: 'One', action: <button type="button">Undo</button> });
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText('One')).toBeNull();
    show({ title: 'Two' });
    fireEvent.keyDown(screen.getByRole('status'), { key: 'Escape' });
    expect(screen.queryByText('Two')).toBeNull();
    const id = show({ title: 'Three' });
    act(() => api?.dismiss(id));
    expect(screen.queryByText('Three')).toBeNull();
    show({ title: 'Four' });
    show({ title: 'Five' });
    act(() => api?.clear());
    expect(screen.queryAllByRole('status')).toHaveLength(0);
    expect(document.querySelector('.sb-toasts--top-center')).toBeTruthy();
  });

  it('keeps at most `max` toasts (drops the oldest)', () => {
    render(
      <ToastProvider max={2}>
        <Grab />
      </ToastProvider>,
    );
    show({ title: 'a' });
    show({ title: 'b' });
    show({ title: 'c' });
    expect(screen.getAllByRole('status').map((el) => el.querySelector('.sb-toast__title')?.textContent)).toEqual(['b', 'c']);
  });

  it('useToast outside the provider throws a clear error', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Grab />)).toThrow(/ToastProvider/);
    spy.mockRestore();
  });
});
