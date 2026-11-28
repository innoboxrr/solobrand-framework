/** BM25 over the knowledge, accent- and case-insensitive, with es/en stopwords. */
import type { KnowledgeEntry } from './index.js';

const STOPWORDS: ReadonlySet<string> = new Set(
  (
    'a al algo como con de del el en es esta este esto la las lo los mas o para pero por que se sin su sus un una uno y ya ' +
    'an and are as at be by do does for from how i in is it of on or the to what when where which with you your'
  ).split(' '),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .split(/[^\p{L}\p{N}_]+/u)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export interface SearchHit {
  readonly entry: KnowledgeEntry;
  readonly score: number;
}

interface Doc {
  readonly entry: KnowledgeEntry;
  readonly tf: Map<string, number>;
  readonly length: number;
}

export class Bm25Index {
  private readonly docs: Doc[];
  private readonly df = new Map<string, number>();
  private readonly avgLength: number;

  constructor(
    entries: readonly KnowledgeEntry[],
    private readonly k1 = 1.2,
    private readonly b = 0.75,
  ) {
    this.docs = entries.map((entry) => {
      // Title and tags count three times: they say what the page is about.
      const head = `${entry.title} ${entry.tags.join(' ')} ${entry.id.replace(/[/-]/g, ' ')}`;
      const tokens = [...tokenize(head), ...tokenize(head), ...tokenize(head), ...tokenize(entry.body)];
      const tf = new Map<string, number>();
      for (const t of tokens) tf.set(t, (tf.get(t) ?? 0) + 1);
      for (const t of tf.keys()) this.df.set(t, (this.df.get(t) ?? 0) + 1);
      return { entry, tf, length: tokens.length };
    });
    this.avgLength = this.docs.reduce((n, d) => n + d.length, 0) / Math.max(1, this.docs.length);
  }

  search(query: string, limit = 5): SearchHit[] {
    const terms = [...new Set(tokenize(query))];
    const n = this.docs.length;
    const hits: SearchHit[] = [];
    for (const doc of this.docs) {
      let score = 0;
      for (const term of terms) {
        const f = doc.tf.get(term);
        if (f === undefined) continue;
        const df = this.df.get(term) ?? 0;
        const idf = Math.log(1 + (n - df + 0.5) / (df + 0.5));
        score += (idf * f * (this.k1 + 1)) / (f + this.k1 * (1 - this.b + (this.b * doc.length) / this.avgLength));
      }
      if (score > 0) hits.push({ entry: doc.entry, score });
    }
    return hits.sort((a, b) => b.score - a.score || (a.entry.id < b.entry.id ? -1 : 1)).slice(0, limit);
  }
}

/** The lines of `body` around the first query term, for a short preview. */
export function snippet(body: string, query: string, max = 240): string {
  const terms = tokenize(query);
  const plain = body.replace(/\s+/g, ' ').trim();
  // Fold char by char so indices in `folded` stay valid in `plain`.
  const folded = Array.from(plain, (c) => {
    const f = c.toLowerCase().normalize('NFD').replace(/\p{M}+/gu, '');
    return f.length === c.length ? f : c;
  }).join('');
  let at = -1;
  for (const t of terms) {
    const i = folded.indexOf(t);
    if (i !== -1 && (at === -1 || i < at)) at = i;
  }
  const start = Math.max(0, at - 60);
  const text = plain.slice(start, start + max);
  return `${start > 0 ? '…' : ''}${text}${start + max < plain.length ? '…' : ''}`;
}
