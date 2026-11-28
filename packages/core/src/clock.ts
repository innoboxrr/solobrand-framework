import type { Clock } from './contracts.js';

/** The real clock. */
export const systemClock: Clock = Object.freeze({ now: () => new Date() });

export interface FakeClock extends Clock {
  set(date: Date | string | number): void;
  /** Moves the clock forward (negative moves it back). */
  advance(ms: number): void;
}

function toDate(date: Date | string | number): Date {
  const d = new Date(date instanceof Date ? date.getTime() : date);
  if (Number.isNaN(d.getTime())) throw new RangeError(`fakeClock: invalid date ${String(date)}`);
  return d;
}

/** A clock frozen at `date` for tests. `now()` returns a fresh copy each time. */
export function fakeClock(date: Date | string | number = 0): FakeClock {
  let current = toDate(date).getTime();
  return {
    now: () => new Date(current),
    set: (d) => {
      current = toDate(d).getTime();
    },
    advance: (ms) => {
      current += ms;
    },
  };
}
