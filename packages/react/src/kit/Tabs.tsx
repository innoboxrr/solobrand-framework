import { useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx.js';

export interface TabItem {
  readonly id: string;
  readonly label: ReactNode;
  readonly content: ReactNode;
  readonly disabled?: boolean;
}

export interface TabsProps {
  readonly items: readonly TabItem[];
  /** Selected tab id (controlled). */
  readonly value?: string;
  /** Initially selected tab id (uncontrolled). Defaults to the first enabled tab. */
  readonly defaultValue?: string;
  readonly onChange?: (id: string) => void;
  /** Accessible name of the tab list. */
  readonly label?: string;
  readonly className?: string;
}

/** WAI-ARIA tabs: roving tabindex, ←/→/Home/End move and select, disabled tabs are skipped. */
export function Tabs({ items, value, defaultValue, onChange, label, className }: TabsProps): JSX.Element {
  const base = useId();
  const firstEnabled = items.find((i) => !i.disabled)?.id;
  const [inner, setInner] = useState<string | undefined>(defaultValue ?? firstEnabled);
  const selected = value ?? inner;
  const refs = useRef(new Map<string, HTMLButtonElement>());
  const tabId = (id: string): string => `sb-tabs-${base}-tab-${id}`;
  const panelId = (id: string): string => `sb-tabs-${base}-panel-${id}`;

  const select = (id: string): void => {
    if (value === undefined) setInner(id);
    if (id !== selected) onChange?.(id);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const enabled = items.filter((i) => !i.disabled);
    if (enabled.length === 0) return;
    const at = enabled.findIndex((i) => i.id === selected);
    let next: TabItem | undefined;
    switch (event.key) {
      case 'ArrowRight':
        next = enabled[(at + 1) % enabled.length];
        break;
      case 'ArrowLeft':
        next = enabled[(at - 1 + enabled.length) % enabled.length];
        break;
      case 'Home':
        next = enabled[0];
        break;
      case 'End':
        next = enabled[enabled.length - 1];
        break;
      default:
        return;
    }
    event.preventDefault();
    if (next) {
      select(next.id);
      refs.current.get(next.id)?.focus();
    }
  };

  return (
    <div className={cx('sb-tabs', className)}>
      <div role="tablist" aria-label={label} className="sb-tabs__list" onKeyDown={onKeyDown}>
        {items.map((item) => {
          const isSelected = item.id === selected;
          return (
            <button
              key={item.id}
              ref={(el) => {
                if (el) refs.current.set(item.id, el);
                else refs.current.delete(item.id);
              }}
              type="button"
              role="tab"
              id={tabId(item.id)}
              aria-selected={isSelected}
              aria-controls={panelId(item.id)}
              tabIndex={isSelected ? 0 : -1}
              disabled={item.disabled}
              className="sb-tabs__tab"
              onClick={() => select(item.id)}
            >
              {item.label}
            </button>
          );
        })}
      </div>
      {items.map((item) => (
        <div key={item.id} role="tabpanel" id={panelId(item.id)} aria-labelledby={tabId(item.id)} tabIndex={0} hidden={item.id !== selected} className="sb-tabs__panel">
          {item.id === selected ? item.content : null}
        </div>
      ))}
    </div>
  );
}
