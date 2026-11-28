// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Alert, Card, EmptyState, KitProvider } from './index.js';

afterEach(cleanup);

describe('Card', () => {
  it('with a title it is a region named by its heading', () => {
    const ref = createRef<HTMLElement>();
    render(
      <Card ref={ref} title="Invoices" description="Last 30 days" actions={<button type="button">New</button>} footer={<span>foot</span>} headingLevel={3}>
        body
      </Card>,
    );
    const region = screen.getByRole('region', { name: 'Invoices' });
    expect(region.tagName).toBe('SECTION');
    expect(ref.current).toBe(region);
    expect(screen.getByRole('heading', { level: 3, name: 'Invoices' })).toBeTruthy();
    expect(screen.getByText('Last 30 days')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New' })).toBeTruthy();
    expect(screen.getByText('foot').parentElement?.className).toBe('sb-card__footer');
  });

  it('without a title it is a plain div; flush removes padding', () => {
    const { container } = render(<Card flush>only body</Card>);
    expect(container.firstElementChild?.tagName).toBe('DIV');
    expect(container.querySelector('.sb-card__header')).toBeNull();
    expect(container.querySelector('.sb-card__body--flush')).toBeTruthy();
    expect(screen.queryByRole('region')).toBeNull();
  });
});

describe('Alert', () => {
  it('danger and warning interrupt (role=alert); info and success are status', () => {
    render(
      <>
        <Alert tone="danger" title="Failed" />
        <Alert tone="warning">Careful</Alert>
        <Alert tone="success">Saved</Alert>
        <Alert>FYI</Alert>
      </>,
    );
    expect(screen.getAllByRole('alert')).toHaveLength(2);
    expect(screen.getAllByRole('status')).toHaveLength(2);
    expect(screen.getByText('Failed').className).toBe('sb-alert__title');
  });

  it('dismiss button is labelled (translated) and calls onDismiss', () => {
    const onDismiss = vi.fn();
    render(
      <KitProvider locale="es">
        <Alert onDismiss={onDismiss}>x</Alert>
      </KitProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Descartar' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('custom icon, or none', () => {
    const { container, rerender } = render(<Alert icon={<b>!</b>}>x</Alert>);
    expect(container.querySelector('.sb-alert__icon')?.textContent).toBe('!');
    rerender(<Alert icon={null}>x</Alert>);
    expect(container.querySelector('.sb-alert__icon')).toBeNull();
  });
});

describe('EmptyState', () => {
  it('heading, description, decorative icon and action', () => {
    render(<EmptyState title="No projects yet" description="Create one to start" icon={<svg />} action={<button type="button">Create</button>} headingLevel={2} />);
    expect(screen.getByRole('heading', { level: 2, name: 'No projects yet' })).toBeTruthy();
    expect(screen.getByText('Create one to start')).toBeTruthy();
    expect(document.querySelector('.sb-empty__icon')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
  });

  it('defaults to an h3 with only a title', () => {
    render(<EmptyState title="Nothing" />);
    expect(screen.getByRole('heading', { level: 3 })).toBeTruthy();
    expect(document.querySelector('.sb-empty__description')).toBeNull();
  });
});
