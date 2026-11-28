/**
 * MIME allowlist + magic bytes (T-ST-3, T-RC-6). The declared type must be in `accept`;
 * for the types we can recognise, the first bytes must agree with it; and markup
 * (HTML/SVG/XML) is refused under any declared type that is not explicitly markup.
 */

/** Used when `PutOptions.accept` is not given. Never includes markup. */
export const DEFAULT_ACCEPT: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'text/plain'];

/** Types that can run script when rendered: allowed only when named exactly in `accept`. */
export const ACTIVE_TYPES: readonly string[] = [
  'image/svg+xml',
  'text/html',
  'application/xhtml+xml',
  'text/xml',
  'application/xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/xsl',
  'application/x-shockwave-flash',
];

/** Served `inline`; everything else is `attachment` (T-ST-3). */
export const INLINE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];

/** How many leading bytes the checks need. */
export const SNIFF_BYTES = 512;

/** `Image/PNG; charset=x` → `image/png`; `null` when it is not a `type/subtype`. */
export function normalizeMime(value: string): string | null {
  const base = (value.split(';')[0] ?? '').trim().toLowerCase();
  return /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/.test(base) ? base : null;
}

export function isAccepted(type: string, accept: readonly string[]): boolean {
  for (const raw of accept) {
    const entry = raw.trim().toLowerCase();
    if (entry === type) return true;
    // `image/*` never reaches an active type such as image/svg+xml.
    if (entry.endsWith('/*') && !ACTIVE_TYPES.includes(type) && type.startsWith(entry.slice(0, -1))) return true;
  }
  return false;
}

const startsWith = (b: Uint8Array, sig: readonly number[], at = 0): boolean =>
  b.length >= at + sig.length && sig.every((v, i) => b[at + i] === v);

const ascii = (s: string): number[] => [...s].map((c) => c.charCodeAt(0));

/** The type the bytes prove, for the formats we recognise; `null` otherwise. */
export function sniff(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(head, ascii('%PDF-'))) return 'application/pdf';
  return null;
}

/** True when the head looks like HTML, SVG, XML or script a browser might render. */
export function looksLikeMarkup(head: Uint8Array): boolean {
  // ignoreBOM: false strips a leading BOM; NULs (UTF-16 tricks) are dropped before matching.
  const text = new TextDecoder('utf-8', { fatal: false, ignoreBOM: false })
    .decode(head)
    .split(String.fromCharCode(0))
    .join('')
    .trimStart()
    .toLowerCase();
  if (!text.startsWith('<')) return false;
  return /^<[a-z!?/]/.test(text);
}

/** Recognised formats: a declared one of these must carry its signature. */
const SIGNED_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf'];

export type ContentCheck = 'ok' | 'mismatch';

/** Declared type vs. the first bytes. */
export function checkContent(declared: string, head: Uint8Array): ContentCheck {
  if (SIGNED_TYPES.includes(declared)) return sniff(head) === declared ? 'ok' : 'mismatch';
  if (!ACTIVE_TYPES.includes(declared) && looksLikeMarkup(head)) return 'mismatch';
  return 'ok';
}
