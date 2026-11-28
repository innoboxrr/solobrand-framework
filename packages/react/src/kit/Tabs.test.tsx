// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Tabs, type TabItem } from './index.js';

afterEach(cleanup);

const items: TabItem[] = [
  { id: 'profile', label: 'Profile', content: <p>Profile panel</p> },
  { id: 'billing', label: 'Billing', content: <p>Billing panel</p>, disabled: true },
  { id: 'security', label: 'Security', content: <p>Security panel</p> },
  { id: 'team', label: 'Team', content: <p>Team panel</p> },
];

describe('Tabs', () => {
  it('tablist, tabs and panels wired with ids; first enabled tab selected', () => {
    render(<Tabs items={items} label="Settings" />);
    expect(screen.getByRole('tablist', { name: 'Settings' })).toBeTruthy();
    const tab = screen.getByRole('tab', { name: 'Profile' });
    expect(tab.getAttribute('aria-selected')).toBe('true');
    expect(tab.getAttribute('tabindex')).toBe('0');
    expect(screen.getByRole('tab', { name: 'Security' }).getAttribute('tabindex')).toBe('-1');
    const panel = screen.getByRole('tabpanel', { name: 'Profile' });
    expect(panel.id).toBe(tab.getAttribute('aria-controls'));
    expect(panel.textContent).toBe('Profile panel');
    expect(screen.getAllByRole('tabpanel')).toHaveLength(1); // the others are hidden
  });

  it('arrow keys skip disabled tabs and wrap; Home / End jump; focus follows', () => {
    const onChange = vi.fn();
    render(<Tabs items={items} onChange={onChange} />);
    const list = screen.getByRole('tablist');
    screen.getByRole('tab', { name: 'Profile' }).focus();
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Security' }));
    expect(screen.getByRole('tabpanel').textContent).toBe('Security panel');
    fireEvent.keyDown(list, { key: 'End' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Team' }));
    fireEvent.keyDown(list, { key: 'ArrowRight' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Profile' }));
    fireEvent.keyDown(list, { key: 'ArrowLeft' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Team' }));
    fireEvent.keyDown(list, { key: 'Home' });
    expect(document.activeElement).toBe(screen.getByRole('tab', { name: 'Profile' }));
    fireEvent.keyDown(list, { key: 'x' });
    expect(onChange.mock.calls).toEqual([['security'], ['team'], ['profile'], ['team'], ['profile']]);
  });

  it('click selects; controlled value is respected', () => {
    const onChange = vi.fn();
    const { rerender } = render(<Tabs items={items} value="team" onChange={onChange} />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Team panel');
    fireEvent.click(screen.getByRole('tab', { name: 'Security' }));
    expect(onChange).toHaveBeenCalledWith('security');
    expect(screen.getByRole('tabpanel').textContent).toBe('Team panel');
    rerender(<Tabs items={items} value="security" onChange={onChange} />);
    expect(screen.getByRole('tabpanel').textContent).toBe('Security panel');
  });

  it('defaultValue and all-disabled lists', () => {
    const { rerender } = render(<Tabs items={items} defaultValue="team" />);
    expect(screen.getByRole('tab', { name: 'Team' }).getAttribute('aria-selected')).toBe('true');
    rerender(<Tabs key="b" items={[{ id: 'x', label: 'X', content: 'x', disabled: true }]} />);
    fireEvent.keyDown(screen.getByRole('tablist'), { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: 'X' }).getAttribute('aria-selected')).toBe('false');
  });
});
