import { describe, expect, it } from 'vitest';
import { Bm25Index, snippet, tokenize } from './search.js';

const e = (id: string, title: string, body: string, tags: string[] = []) => ({ id, title, body, tags, locale: 'es' as const });

describe('tokenize', () => {
  it('folds case and accents, drops es/en stopwords and one-letter tokens', () => {
    expect(tokenize('¿Cómo AGREGO una Política para el dueño? How to add a policy')).toEqual(['agrego', 'politica', 'dueno', 'add', 'policy']);
  });
});

describe('Bm25Index', () => {
  const index = new Bm25Index([
    e('a', 'Tokens de API', 'Los tokens llevan scopes. tokens tokens.'),
    e('b', 'Modelos', 'Un modelo en D1 con migraciones; menciona tokens una vez.'),
    e('c', 'Huecos', 'La lógica va en huecos.', ['logica']),
  ]);

  it('ranks the page about the term first, title weighs more than body', () => {
    expect(index.search('tokens').map((h) => h.entry.id)).toEqual(['a', 'b']);
    expect(index.search('lógica')[0]?.entry.id).toBe('c');
  });

  it('respects the limit, and nothing matches nothing', () => {
    expect(index.search('tokens', 1)).toHaveLength(1);
    expect(index.search('kubernetes')).toEqual([]);
    expect(index.search('')).toEqual([]);
    expect(new Bm25Index([]).search('x')).toEqual([]);
  });

  it('orders ties by id', () => {
    const tie = new Bm25Index([e('z', 'x', 'same'), e('m', 'x', 'same')]);
    expect(tie.search('same').map((h) => h.entry.id)).toEqual(['m', 'z']);
  });
});

describe('snippet', () => {
  it('shows text around the first matching term, accent-insensitive, with ellipses', () => {
    const body = `${'relleno '.repeat(40)}La política de dueño responde 404. ${'fin '.repeat(80)}`;
    const s = snippet(body, 'politica');
    expect(s.startsWith('…')).toBe(true);
    expect(s.endsWith('…')).toBe(true);
    expect(s).toContain('política de dueño');
  });

  it('starts at the beginning when nothing matches and adds no ellipsis to short text', () => {
    expect(snippet('short   text', 'zzz')).toBe('short text');
  });
});
