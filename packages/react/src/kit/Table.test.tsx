// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nextSort, Table, type TableColumn } from './index.js';

afterEach(cleanup);

interface User {
  id: number;
  name: string;
  email: string;
}
const users: User[] = [
  { id: 1, name: 'Ana', email: 'ana@x.dev' },
  { id: 2, name: 'Luis', email: 'luis@x.dev' },
];
const columns: TableColumn<User>[] = [
  { key: 'name', header: 'Name', cell: (u) => u.name, sortable: true, rowHeader: true, width: '12rem' },
  { key: 'email', header: <em>Email</em>, label: 'Email', cell: (u) => u.email, sortable: true, headerSlot: <button type="button">Filter</button> },
  { key: 'actions', header: 'Actions', cell: (u) => <button type="button">Edit {u.name}</button>, align: 'end' },
];

describe('Table', () => {
  it('renders a named, keyboard-scrollable region with headers and rows', () => {
    render(<Table caption="Users" columns={columns} rows={users} rowKey={(u) => u.id} />);
    const region = screen.getByRole('region', { name: 'Users' });
    expect(region.getAttribute('tabindex')).toBe('0');
    const table = screen.getByRole('table', { name: 'Users' });
    expect(within(table).getAllByRole('columnheader')).toHaveLength(3);
    expect(within(table).getAllByRole('rowheader').map((c) => c.textContent)).toEqual(['Ana', 'Luis']);
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(screen.getByRole('button', { name: 'Filter' })).toBeTruthy();
    expect(within(table).getAllByRole('columnheader')[0]?.getAttribute('style')).toContain('width: 12rem');
    expect(screen.getByRole('button', { name: 'Edit Ana' }).parentElement?.className).toContain('sb-align-end');
  });

  it('sortable headers are buttons with aria-sort, and report the next sort', () => {
    const onSortChange = vi.fn();
    const { rerender } = render(<Table columns={columns} rows={users} rowKey={(u) => u.id} sort={{ key: 'name', direction: 'asc' }} onSortChange={onSortChange} />);
    const [nameTh, emailTh, actionsTh] = screen.getAllByRole('columnheader');
    expect(nameTh?.getAttribute('aria-sort')).toBe('ascending');
    expect(emailTh?.getAttribute('aria-sort')).toBe('none');
    expect(actionsTh?.hasAttribute('aria-sort')).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Name' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'name', direction: 'desc' });
    fireEvent.click(screen.getByRole('button', { name: 'Sort by Email' }));
    expect(onSortChange).toHaveBeenLastCalledWith({ key: 'email', direction: 'asc' });
    rerender(<Table columns={columns} rows={users} rowKey={(u) => u.id} sort={{ key: 'name', direction: 'desc' }} onSortChange={onSortChange} />);
    expect(screen.getAllByRole('columnheader')[0]?.getAttribute('aria-sort')).toBe('descending');
  });

  it('without onSortChange headers are plain text', () => {
    render(<Table columns={columns} rows={users} rowKey={(u) => u.id} />);
    expect(screen.queryByRole('button', { name: /Sort by/ })).toBeNull();
    expect(screen.queryByRole('region')).toBeNull();
  });

  it('empty row spans all columns, default text translated, or custom', () => {
    const { rerender } = render(<Table columns={columns} rows={[]} rowKey={(u) => u.id} />);
    const cell = screen.getByText('No results.');
    expect(cell.getAttribute('colspan')).toBe('3');
    rerender(<Table columns={columns} rows={[]} rowKey={(u) => u.id} empty={<span>Invite someone</span>} />);
    expect(screen.getByText('Invite someone')).toBeTruthy();
  });

  it('loading with no rows shows a status row; with rows keeps them and marks aria-busy', () => {
    const { rerender } = render(<Table columns={columns} rows={[]} rowKey={(u) => u.id} loading />);
    expect(screen.getByRole('status').textContent).toBe('Loading rows…');
    expect(screen.queryByText('No results.')).toBeNull();
    expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true');
    rerender(<Table columns={columns} rows={users} rowKey={(u) => u.id} loading dense striped captionHidden={false} caption="U" />);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getAllByRole('row')[1]?.className).toContain('sb-table__row--stale');
    expect(screen.getByRole('table').className).toContain('sb-table--dense');
    expect(document.querySelector('caption')?.className).not.toContain('sb-sr-only');
  });

  it('nextSort flips the same column and starts a new one ascending', () => {
    expect(nextSort(null, 'a')).toEqual({ key: 'a', direction: 'asc' });
    expect(nextSort({ key: 'a', direction: 'asc' }, 'a')).toEqual({ key: 'a', direction: 'desc' });
    expect(nextSort({ key: 'a', direction: 'desc' }, 'a')).toEqual({ key: 'a', direction: 'asc' });
    expect(nextSort({ key: 'a', direction: 'desc' }, 'b')).toEqual({ key: 'b', direction: 'asc' });
  });

  it('a column without a string header falls back to its key for the sort label', () => {
    render(<Table columns={[{ key: 'when', header: <i>⏱</i>, cell: () => 'x', sortable: true }]} rows={[1]} rowKey={(r) => r} onSortChange={() => {}} />);
    expect(screen.getByRole('button', { name: 'Sort by when' })).toBeTruthy();
  });
});

describe('Table (markup mode, what the generator emits)', () => {
  it('wraps your own thead/tbody in the styled, scrollable table', () => {
    render(
      <Table caption="Clientes" className="extra" dense>
        <thead>
          <tr>
            <th scope="col">Nombre</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Ana</td>
          </tr>
        </tbody>
      </Table>,
    );
    const table = screen.getByRole('table', { name: 'Clientes' });
    expect(table.className).toContain('sb-table');
    expect(table.className).toContain('sb-table--dense');
    expect(table.className).toContain('extra');
    expect(screen.getByRole('region', { name: 'Clientes' })).toBeTruthy();
    expect(screen.getByRole('columnheader', { name: 'Nombre' })).toBeTruthy();
    expect(screen.getByRole('cell', { name: 'Ana' })).toBeTruthy();
  });

  it('without a caption it is a plain wrapper; loading sets aria-busy', () => {
    render(
      <Table loading striped>
        <tbody>
          <tr>
            <td>x</td>
          </tr>
        </tbody>
      </Table>,
    );
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('table').getAttribute('aria-busy')).toBe('true');
    expect(document.querySelector('caption')).toBeNull();
  });
});
