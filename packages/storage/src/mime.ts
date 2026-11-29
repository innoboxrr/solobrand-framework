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

/**
 * Served `inline`; everything else is `attachment` (T-ST-3). Raster images and the two web
 * video formats: none of them can run script, and a `<video>` (Safari above all) needs its
 * real type, not `application/octet-stream` (#18).
 */
export const INLINE_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm'];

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

const AVIF_BRANDS = new Set(['avif', 'avis']);
/** ISO base media brands that are video (MP4 family), never an image (HEIF, AVIF). */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'iso7', 'iso8', 'iso9', 'mp41', 'mp42', 'mp71', 'avc1', 'dash', 'msnv', 'M4V ', 'f4v ', 'mmp4']);
const IMAGE_BRANDS = new Set(['avif', 'avis', 'heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'mif2']);

const brandAt = (b: Uint8Array, at: number): string => String.fromCharCode(b[at] ?? 0, b[at + 1] ?? 0, b[at + 2] ?? 0, b[at + 3] ?? 0);

/**
 * An ISO base media file starts with its `ftyp` box: size (4), `ftyp`, the major brand,
 * a minor version, then compatible brands up to the box's end. AVIF names `avif`/`avis`;
 * MP4 a video brand and no image brand (a HEIF still is not a video).
 */
function sniffFtyp(head: Uint8Array): string | null {
  if (!startsWith(head, ascii('ftyp'), 4)) return null;
  const size = ((head[0] ?? 0) << 24) | ((head[1] ?? 0) << 16) | ((head[2] ?? 0) << 8) | (head[3] ?? 0);
  if (size < 16) return null;
  const end = Math.min(size, head.length);
  const brands = [brandAt(head, 8)];
  for (let at = 16; at + 4 <= end; at += 4) brands.push(brandAt(head, at));
  if (brands.some((b) => AVIF_BRANDS.has(b))) return 'image/avif';
  if (brands.some((b) => IMAGE_BRANDS.has(b))) return null;
  return brands.some((b) => MP4_BRANDS.has(b)) ? 'video/mp4' : null;
}

/**
 * WebM is Matroska with DocType `webm`: the EBML header (1A 45 DF A3), and inside it the
 * DocType element (42 82), its size as a one-byte vint, then the ASCII name.
 */
function sniffWebm(head: Uint8Array): string | null {
  if (!startsWith(head, [0x1a, 0x45, 0xdf, 0xa3])) return null;
  for (let at = 4; at + 3 < Math.min(head.length, 64); at++) {
    if (head[at] !== 0x42 || head[at + 1] !== 0x82) continue;
    const vint = head[at + 2] ?? 0;
    if ((vint & 0x80) === 0) return null;
    const len = vint & 0x7f;
    const name = String.fromCharCode(...head.subarray(at + 3, at + 3 + len));
    return name === 'webm' ? 'video/webm' : null;
  }
  return null;
}

/** The type the bytes prove, for the formats we recognise; `null` otherwise. */
export function sniff(head: Uint8Array): string | null {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, ascii('GIF87a')) || startsWith(head, ascii('GIF89a'))) return 'image/gif';
  if (startsWith(head, ascii('RIFF')) && startsWith(head, ascii('WEBP'), 8)) return 'image/webp';
  if (startsWith(head, ascii('%PDF-'))) return 'application/pdf';
  return sniffFtyp(head) ?? sniffWebm(head);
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
const SIGNED_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf', 'image/avif', 'video/mp4', 'video/webm'];

export type ContentCheck = 'ok' | 'mismatch';

/** Declared type vs. the first bytes. */
export function checkContent(declared: string, head: Uint8Array): ContentCheck {
  if (SIGNED_TYPES.includes(declared)) return sniff(head) === declared ? 'ok' : 'mismatch';
  if (!ACTIVE_TYPES.includes(declared) && looksLikeMarkup(head)) return 'mismatch';
  return 'ok';
}
