/** Integer cents → the major-units string an input starts with (`1250` → `12.50`), at generation time. */
export function fromCentsLiteral(cents: number): string {
  const abs = Math.abs(Math.trunc(cents));
  return `${cents < 0 ? '-' : ''}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}
