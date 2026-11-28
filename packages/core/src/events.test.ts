import { describe, expect, it, vi } from 'vitest';
import type { Application, Logger } from './index.js';
import { Events, describeError } from './index.js';

function bus() {
  const logger: Logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const app = { name: 'fake-app' } as unknown as Application;
  return { events: new Events(() => app, () => logger), logger, app };
}

describe('EventBus', () => {
  it('runs listeners in order with the payload and the app', async () => {
    const { events, app } = bus();
    const seen: string[] = [];
    events.on<{ n: number }>('user.registered', (p, a) => {
      expect(a).toBe(app);
      seen.push(`a${p.n}`);
    });
    events.on<{ n: number }>('user.registered', async (p) => {
      await Promise.resolve();
      seen.push(`b${p.n}`);
    });
    events.on('user.registered', () => {
      seen.push('c');
    });
    await events.emit('user.registered', { n: 1 });
    expect(seen).toEqual(['a1', 'b1', 'c']);
  });

  it('awaits each listener before the next', async () => {
    const { events } = bus();
    const seen: string[] = [];
    events.on('e', async () => {
      await new Promise((r) => setTimeout(r, 5));
      seen.push('slow');
    });
    events.on('e', () => {
      seen.push('fast');
    });
    await events.emit('e', null);
    expect(seen).toEqual(['slow', 'fast']);
  });

  it('a throwing listener is reported and the rest still run', async () => {
    const { events, logger } = bus();
    const seen: string[] = [];
    events.on('e', () => {
      throw new Error('sync boom');
    });
    events.on('e', () => Promise.reject(new Error('async boom')));
    events.on('e', () => {
      seen.push('ok');
    });
    await expect(events.emit('e', 1)).resolves.toBeUndefined();
    expect(seen).toEqual(['ok']);
    expect(logger.error).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith(
      'events.listener_failed',
      expect.objectContaining({ event: 'e', listener: 0, error: expect.objectContaining({ message: 'sync boom' }) }),
    );
    expect(logger.error).toHaveBeenCalledWith(
      'events.listener_failed',
      expect.objectContaining({ listener: 1, error: expect.objectContaining({ message: 'async boom' }) }),
    );
  });

  it('on returns an unsubscribe that removes only that listener, idempotently', async () => {
    const { events } = bus();
    const fn = vi.fn();
    const off1 = events.on('e', fn);
    events.on('e', fn);
    off1();
    off1();
    await events.emit('e', 0);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(events.count('e')).toBe(1);
  });

  it('emitting an event nobody listens to is fine', async () => {
    const { events } = bus();
    await expect(events.emit('nobody', {})).resolves.toBeUndefined();
    expect(events.count('nobody')).toBe(0);
  });

  it('events are isolated by name', async () => {
    const { events } = bus();
    const fn = vi.fn();
    events.on('a', fn);
    await events.emit('b', 1);
    expect(fn).not.toHaveBeenCalled();
  });

  it('listeners added or removed during emit apply from the next emit', async () => {
    const { events } = bus();
    const late = vi.fn();
    let off: () => void = () => {};
    const removed = vi.fn();
    events.on('e', () => {
      events.on('e', late);
      off();
    });
    off = events.on('e', removed);
    await events.emit('e', 1);
    expect(late).not.toHaveBeenCalled();
    expect(removed).toHaveBeenCalledTimes(1);
    await events.emit('e', 2);
    expect(late).toHaveBeenCalledTimes(1);
    expect(removed).toHaveBeenCalledTimes(1);
  });
});

describe('describeError', () => {
  it('describes errors and non-errors', () => {
    const e = Object.assign(new Error('x'), { code: 'forbidden' });
    expect(describeError(e)).toMatchObject({ name: 'Error', message: 'x', code: 'forbidden' });
    expect(describeError('str')).toEqual({ value: 'str' });
  });
});
