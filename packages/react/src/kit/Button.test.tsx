// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Badge, Button, Spinner } from './index.js';

afterEach(cleanup);

describe('Button', () => {
  it('is a type="button" with the variant and size classes, and forwards the ref', () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <Button ref={ref} variant="danger" size="lg" className="extra">
        Delete
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Delete' });
    expect(btn.getAttribute('type')).toBe('button');
    expect(btn.className).toContain('sb-btn--danger');
    expect(btn.className).toContain('sb-btn--lg');
    expect(btn.className).toContain('extra');
    expect(ref.current).toBe(btn);
  });

  it('defaults to primary / md and keeps type="submit" when asked', () => {
    render(<Button type="submit">Save</Button>);
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn.className).toContain('sb-btn--primary');
    expect(btn.className).toContain('sb-btn--md');
    expect(btn.getAttribute('type')).toBe('submit');
  });

  it('calls onClick', () => {
    const onClick = vi.fn();
    render(<Button onClick={onClick}>Go</Button>);
    fireEvent.click(screen.getByRole('button'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('loading: aria-busy, aria-disabled, stays focusable, blocks clicks and submits', () => {
    const onClick = vi.fn();
    const onSubmit = vi.fn((e: { preventDefault(): void }) => e.preventDefault());
    render(
      <form onSubmit={onSubmit}>
        <Button type="submit" loading onClick={onClick}>
          Save
        </Button>
      </form>,
    );
    const btn = screen.getByRole('button', { name: 'Save' });
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    expect(btn.hasAttribute('disabled')).toBe(false);
    btn.focus();
    expect(document.activeElement).toBe(btn);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
    // The spinner inside is decorative: no extra status role competing with the label.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('disabled is a real disabled button', () => {
    const onClick = vi.fn();
    render(
      <Button disabled onClick={onClick} leadingIcon={<i data-testid="lead" />} trailingIcon={<i data-testid="trail" />}>
        No
      </Button>,
    );
    const btn = screen.getByRole('button');
    expect(btn.hasAttribute('disabled')).toBe(true);
    fireEvent.click(btn);
    expect(onClick).not.toHaveBeenCalled();
    expect(screen.getByTestId('lead')).toBeTruthy();
    expect(screen.getByTestId('trail')).toBeTruthy();
  });

  it('icon-only button needs (and keeps) its aria-label', () => {
    render(<Button aria-label="Settings" variant="ghost" fullWidth leadingIcon={<svg />} />);
    const btn = screen.getByRole('button', { name: 'Settings' });
    expect(btn.className).toContain('sb-btn--block');
    expect(btn.querySelector('.sb-btn__label')).toBeNull();
  });
});

describe('Spinner', () => {
  it('is a status with a translated label', () => {
    render(<Spinner />);
    expect(screen.getByRole('status').textContent).toBe('Loading…');
  });

  it('accepts its own label and size', () => {
    render(<Spinner label="Saving" size="lg" />);
    expect(screen.getByRole('status', { name: '' }).textContent).toBe('Saving');
    expect(document.querySelector('.sb-spinner--lg')).toBeTruthy();
  });

  it('decorative: no role, aria-hidden', () => {
    const { container } = render(<Spinner decorative />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  });
});

describe('Badge', () => {
  it('renders the tone class, the optional dot and forwards props', () => {
    render(
      <Badge tone="success" dot title="state">
        Active
      </Badge>,
    );
    const badge = screen.getByText('Active');
    expect(badge.className).toContain('sb-badge--success');
    expect(badge.getAttribute('title')).toBe('state');
    expect(badge.querySelector('.sb-badge__dot')?.getAttribute('aria-hidden')).toBe('true');
  });

  it('defaults to neutral without a dot', () => {
    render(<Badge>Draft</Badge>);
    expect(screen.getByText('Draft').className).toContain('sb-badge--neutral');
    expect(document.querySelector('.sb-badge__dot')).toBeNull();
  });
});
