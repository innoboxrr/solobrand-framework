import type { ReactNode, TableHTMLAttributes } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';
import { SortIcon } from './icons.js';
import { Spinner } from './Spinner.js';

export type SortDirection = 'asc' | 'desc';

export interface TableSort {
  readonly key: string;
  readonly direction: SortDirection;
}

export interface TableColumn<T> {
  /** Stable id of the column; also the key sent in `onSortChange`. */
  readonly key: string;
  readonly header: ReactNode;
  /** Plain-text name of the column, used for the sort button's label when `header` is not a string. */
  readonly label?: string;
  readonly cell: (row: T, index: number) => ReactNode;
  readonly sortable?: boolean;
  readonly align?: 'start' | 'center' | 'end';
  /** CSS width (e.g. "8rem", "20%"). */
  readonly width?: string;
  /** Extra header content after the title/sort button (a filter, a menu…). */
  readonly headerSlot?: ReactNode;
  /** Use a <th scope="row"> for this column's cells (usually the name column). */
  readonly rowHeader?: boolean;
}

export interface TableProps<T> {
  readonly children?: never;
  readonly columns: readonly TableColumn<T>[];
  readonly rows: readonly T[];
  readonly rowKey: (row: T, index: number) => string | number;
  /** Current sort (controlled). Sorting itself happens in your query, not here. */
  readonly sort?: TableSort | null;
  /** Called with the next sort: same column flips direction, a new column starts ascending. */
  readonly onSortChange?: (sort: TableSort) => void;
  readonly loading?: boolean;
  /** Shown when `rows` is empty and not loading. Defaults to the `kit.table.empty` key. */
  readonly empty?: ReactNode;
  /** Accessible name of the table; also labels the scroll region. */
  readonly caption?: string;
  /** Keeps the caption for screen readers only. Default true. */
  readonly captionHidden?: boolean;
  readonly dense?: boolean;
  readonly striped?: boolean;
  readonly className?: string;
}

/** Markup mode: `<Table>` styles and wraps your own <thead>/<tbody> (what the generator emits). */
export interface TableMarkupProps extends TableHTMLAttributes<HTMLTableElement> {
  readonly children: ReactNode;
  readonly columns?: never;
  readonly caption?: string;
  readonly captionHidden?: boolean;
  readonly loading?: boolean;
  readonly dense?: boolean;
  readonly striped?: boolean;
}

function ariaSort(sort: TableSort | null | undefined, key: string): 'ascending' | 'descending' | 'none' {
  if (!sort || sort.key !== key) return 'none';
  return sort.direction === 'asc' ? 'ascending' : 'descending';
}

export function nextSort(sort: TableSort | null | undefined, key: string): TableSort {
  if (sort && sort.key === key) return { key, direction: sort.direction === 'asc' ? 'desc' : 'asc' };
  return { key, direction: 'asc' };
}

export function Table<T>(props: TableProps<T> | TableMarkupProps): JSX.Element {
  if (props.columns === undefined) return <MarkupTable {...props} />;
  return <DataTable {...props} />;
}

function MarkupTable({ children, caption, captionHidden = true, loading = false, dense = false, striped = false, className, ...rest }: TableMarkupProps): JSX.Element {
  return (
    <div className="sb-table-wrap" {...(caption !== undefined ? { role: 'region', 'aria-label': caption, tabIndex: 0 } : {})}>
      <table {...rest} className={cx('sb-table', dense && 'sb-table--dense', striped && 'sb-table--striped', className)} aria-busy={loading || undefined}>
        {caption !== undefined && <caption className={cx('sb-table__caption', captionHidden && 'sb-sr-only')}>{caption}</caption>}
        {children}
      </table>
    </div>
  );
}

function DataTable<T>({
  columns,
  rows,
  rowKey,
  sort,
  onSortChange,
  loading = false,
  empty,
  caption,
  captionHidden = true,
  dense = false,
  striped = false,
  className,
}: TableProps<T>): JSX.Element {
  const t = useKitText();
  const span = Math.max(columns.length, 1);
  const showLoadingRow = loading && rows.length === 0;
  const showEmptyRow = !loading && rows.length === 0;
  return (
    <div
      className={cx('sb-table-wrap', className)}
      // A scrollable region must be reachable by keyboard and have a name.
      {...(caption !== undefined ? { role: 'region', 'aria-label': caption, tabIndex: 0 } : {})}
    >
      <table className={cx('sb-table', dense && 'sb-table--dense', striped && 'sb-table--striped')} aria-busy={loading || undefined}>
        {caption !== undefined && <caption className={cx('sb-table__caption', captionHidden && 'sb-sr-only')}>{caption}</caption>}
        <thead>
          <tr>
            {columns.map((col) => {
              const direction = ariaSort(sort, col.key);
              const sortable = col.sortable === true && onSortChange !== undefined;
              const name = col.label ?? (typeof col.header === 'string' ? col.header : col.key);
              return (
                <th
                  key={col.key}
                  scope="col"
                  aria-sort={col.sortable ? direction : undefined}
                  style={col.width !== undefined ? { width: col.width } : undefined}
                  className={cx('sb-table__th', col.align && `sb-align-${col.align}`)}
                >
                  <span className="sb-table__th-inner">
                    {sortable ? (
                      <button
                        type="button"
                        className="sb-table__sort"
                        aria-label={t('kit.table.sortBy', { column: name })}
                        onClick={() => onSortChange(nextSort(sort, col.key))}
                      >
                        <span aria-hidden="true">{col.header}</span>
                        <SortIcon direction={direction === 'ascending' ? 'asc' : direction === 'descending' ? 'desc' : 'none'} className="sb-table__sort-icon" />
                      </button>
                    ) : (
                      col.header
                    )}
                    {col.headerSlot}
                  </span>
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {showLoadingRow && (
            <tr className="sb-table__state">
              <td colSpan={span}>
                <Spinner label={t('kit.table.loading')} />
              </td>
            </tr>
          )}
          {showEmptyRow && (
            <tr className="sb-table__state">
              <td colSpan={span}>{empty ?? t('kit.table.empty')}</td>
            </tr>
          )}
          {rows.map((row, i) => (
            <tr key={rowKey(row, i)} className={cx(loading && 'sb-table__row--stale')}>
              {columns.map((col) => {
                const Cell = col.rowHeader ? 'th' : 'td';
                return (
                  <Cell key={col.key} scope={col.rowHeader ? 'row' : undefined} className={cx(col.align && `sb-align-${col.align}`)}>
                    {col.cell(row, i)}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
