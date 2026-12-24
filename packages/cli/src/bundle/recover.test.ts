/** P24-310: what `sb-recover.js` does in the page, and when it does nothing. */
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RECOVER_SOURCE } from './recover.js';

const SOURCE = RECOVER_SOURCE.replace('__ASSETS__', '/assets/');
afterEach(() => void vi.useRealTimers());

/** A page as the browser has it while it loads; `reloads` counts, and `store` outlives each load. */
function page(options: { store?: Map<string, string> | null; lang?: string; type?: string } = {}) {
  const store = options.store === undefined ? new Map<string, string>() : options.store;
  const dom = new JSDOM(`<!doctype html><html lang="${options.lang ?? 'en'}"><head></head><body><div id="root"></div></body></html>`, { url: 'https://app.test/nosotros' });
  const d = dom.window.document;
  let reloads = 0;
  const location = { origin: 'https://app.test', reload: () => void reloads++ };
  const sessionStorage = {
    getItem: (k: string) => { if (store === null) throw new Error('denied'); return store.get(k) ?? null; },
    setItem: (k: string, v: string) => void store?.set(k, v),
    removeItem: (k: string) => void store?.delete(k),
  };
  const performance = { getEntriesByType: () => [{ type: options.type ?? 'navigate' }] };
  new Function('window', 'document', 'location', 'sessionStorage', 'performance', 'navigator', SOURCE)(dom.window, d, location, sessionStorage, performance, { language: 'en' });
  const fails = (tag: 'script' | 'link', url: string, rel = 'stylesheet') => {
    const el = d.createElement(tag);
    if (tag === 'script') (el as HTMLScriptElement).src = url;
    else Object.assign(el, { rel, href: url });
    d.head.appendChild(el);
    el.dispatchEvent(new dom.window.Event('error'));
  };
  return {
    fails,
    loaded: () => void dom.window.dispatchEvent(new dom.window.Event('load')),
    chunk: () => void dom.window.dispatchEvent(new dom.window.Event('vite:preloadError')),
    draw: () => void (d.getElementById('root') as HTMLElement).appendChild(d.createElement('main')),
    clear: () => (d.getElementById('root') as HTMLElement).replaceChildren(),
    text: () => (d.getElementById('root') as HTMLElement).textContent,
    reloads: () => reloads,
  };
}

describe('sb-recover.js', () => {
  it('the page\'s own script, or its stylesheet, is not there: it loads again', () => {
    vi.useFakeTimers();
    for (const [tag, url] of [['script', '/assets/index-old.js'], ['link', '/assets/index-old.css']] as const) {
      const p = page();
      p.fails(tag, url);
      expect(p.reloads()).toBe(0);
      vi.advanceTimersByTime(300);
      expect([tag, p.reloads()]).toEqual([tag, 1]);
    }
  });

  it('waits longer each time, and after five in a minute says so instead of staying blank; its button starts over', () => {
    vi.useFakeTimers();
    const store = new Map<string, string>();
    for (const wait of [300, 1000, 2000, 4000, 8000]) {
      const p = page({ store });
      p.fails('script', '/assets/a.js');
      vi.advanceTimersByTime(wait - 1);
      expect(p.reloads()).toBe(0);
      vi.advanceTimersByTime(1);
      expect([wait, p.reloads(), p.text()]).toEqual([wait, 1, '']);
    }
    const last = page({ store, lang: 'es' });
    last.fails('script', '/assets/a.js');
    vi.advanceTimersByTime(60_000 - 15_301);
    expect([last.reloads(), last.text()]).toEqual([0, 'La página no terminó de cargar.Volver a intentar']);
    // A minute later it is another story.
    vi.advanceTimersByTime(60_000);
    const later = page({ store });
    later.fails('script', '/assets/a.js');
    vi.advanceTimersByTime(300);
    expect(later.reloads()).toBe(1);
  });

  it('a part loaded later: again if it left the screen blank; what is still on screen is never taken away', () => {
    vi.useFakeTimers();
    const p = page();
    p.draw();
    p.loaded();
    p.chunk();
    p.fails('link', '/assets/later.css');
    vi.advanceTimersByTime(60_000);
    expect(p.reloads()).toBe(0);
    p.clear();
    p.chunk();
    vi.advanceTimersByTime(300);
    expect(p.reloads()).toBe(1);
  });

  it('files that are not the app\'s, and images, are none of its business; several failures are one reload', () => {
    vi.useFakeTimers();
    const p = page();
    p.fails('script', 'https://maps.example/assets/x.js');
    p.fails('script', '/other/x.js');
    p.fails('link', '/assets/icon.svg', 'icon');
    vi.advanceTimersByTime(60_000);
    expect(p.reloads()).toBe(0);
    p.fails('script', '/assets/a.js');
    p.fails('script', '/assets/b.js');
    vi.advanceTimersByTime(300);
    expect(p.reloads()).toBe(1);
  });

  it('with nowhere to count it tries once, never in a loop', () => {
    vi.useFakeTimers();
    const first = page({ store: null });
    first.fails('script', '/assets/a.js');
    vi.advanceTimersByTime(300);
    expect(first.reloads()).toBe(1);
    const second = page({ store: null, type: 'reload' });
    second.fails('script', '/assets/a.js');
    vi.advanceTimersByTime(60_000);
    expect([second.reloads(), second.text()]).toEqual([0, 'The page did not finish loading.Try again']);
  });
});
