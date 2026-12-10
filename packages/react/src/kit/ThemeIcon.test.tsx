// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ThemeIcon } from './index.js';

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset['theme'];
});

describe('ThemeIcon', () => {
  it('a sun while the page is light, a moon while it is dark, following data-theme on <html>', async () => {
    document.documentElement.dataset['theme'] = 'light';
    const { container } = render(<ThemeIcon className="h-4 w-4" />);
    const icon = (): SVGElement | null => container.querySelector('svg');
    expect(icon()?.getAttribute('data-theme-icon')).toBe('light');
    expect(icon()?.querySelector('circle')).not.toBeNull();
    expect(icon()?.getAttribute('class')).toBe('h-4 w-4');
    expect(icon()?.getAttribute('aria-hidden')).toBe('true');
    await act(async () => {
      document.documentElement.dataset['theme'] = 'dark';
      await new Promise((r) => setTimeout(r, 0));
    });
    expect(icon()?.getAttribute('data-theme-icon')).toBe('dark');
    expect(icon()?.querySelector('circle')).toBeNull();
  });

  it('no data-theme yet: light (sun)', () => {
    const { container } = render(<ThemeIcon />);
    expect(container.querySelector('svg')?.getAttribute('data-theme-icon')).toBe('light');
  });
});
