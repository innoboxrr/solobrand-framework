import type { HTMLAttributes } from 'react';
import { cx } from './cx.js';
import { useKitText } from './i18n.js';
import { ChevronLeftIcon, ChevronRightIcon } from './icons.js';

export type PageItem = number | 'gap';

/** Pages to show: first, last, the current one with `siblings` on each side, gaps in between. */
export function pageItems(page: number, pageCount: number, siblings = 1): PageItem[] {
  const count = Math.max(0, Math.floor(pageCount));
  if (count === 0) return [];
  const current = Math.min(Math.max(1, Math.floor(page)), count);
  const s = Math.max(0, Math.floor(siblings));
  // first + last + current + 2*siblings + 2 gaps
  if (count <= 5 + 2 * s) return Array.from({ length: count }, (_, i) => i + 1);
  let start = Math.max(2, current - s);
  let end = Math.min(count - 1, current + s);
  // Keep the number of slots constant near the edges.
  if (current - s <= 3) {
    start = 2;
    end = 3 + 2 * s;
  }
  if (current + s >= count - 2) {
    start = count - 2 - 2 * s;
    end = count - 1;
  }
  const items: PageItem[] = [1];
  if (start > 2) items.push('gap');
  for (let p = start; p <= end; p++) items.push(p);
  if (end < count - 1) items.push('gap');
  items.push(count);
  return items;
}

export interface PaginationProps extends Omit<HTMLAttributes<HTMLElement>, 'onChange'> {
  /** 1-based current page (`meta.page` from `paginate()`). */
  readonly page: number;
  /** Total pages (`meta.lastPage`). */
  readonly pageCount: number;
  readonly onPageChange: (page: number) => void;
  readonly siblings?: number;
  /** Accessible name of the <nav>; defaults to the `kit.pagination.label` key. */
  readonly label?: string;
}

export function Pagination({ page, pageCount, onPageChange, siblings = 1, label, className, ...rest }: PaginationProps): JSX.Element | null {
  const t = useKitText();
  const items = pageItems(page, pageCount, siblings);
  if (items.length <= 1) return null;
  const last = Math.floor(pageCount);
  const current = Math.min(Math.max(1, Math.floor(page)), last);
  const go = (p: number): void => {
    if (p >= 1 && p <= last && p !== current) onPageChange(p);
  };
  return (
    <nav aria-label={label ?? t('kit.pagination.label')} {...rest} className={cx('sb-pagination', className)}>
      <ul className="sb-pagination__list">
        <li>
          <button type="button" className="sb-pagination__btn" aria-label={t('kit.pagination.previous')} disabled={current <= 1} onClick={() => go(current - 1)}>
            <ChevronLeftIcon />
          </button>
        </li>
        {items.map((item, i) =>
          item === 'gap' ? (
            <li key={`gap-${i}`} className="sb-pagination__gap" aria-hidden="true">
              …
            </li>
          ) : (
            <li key={item}>
              <button
                type="button"
                className="sb-pagination__btn"
                aria-label={t('kit.pagination.page', { page: item })}
                aria-current={item === current ? 'page' : undefined}
                onClick={() => go(item)}
              >
                {item}
              </button>
            </li>
          ),
        )}
        <li>
          <button type="button" className="sb-pagination__btn" aria-label={t('kit.pagination.next')} disabled={current >= last} onClick={() => go(current + 1)}>
            <ChevronRightIcon />
          </button>
        </li>
      </ul>
    </nav>
  );
}
