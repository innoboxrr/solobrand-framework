/** Names for `sb make:*`: validated identifiers, so a name is never a path. */

/** `Flight`, `StoreFlightRequest`: PascalCase, letters and digits, ≤ 64. */
export function isPascal(name: string): boolean {
  return name.length <= 64 && /^[A-Z][A-Za-z0-9]*$/.test(name);
}

/** `create_flights`: snake_case, ≤ 80. */
export function isSnake(name: string): boolean {
  return name.length <= 80 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/.test(name);
}

/** `FlightTicket` → `flight_ticket`. */
export function snake(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .toLowerCase();
}

export function kebab(name: string): string {
  return snake(name).replace(/_/g, '-');
}

/** `FlightTicket` → `flightTicket`; `create_flights` → `createFlights`. */
export function camel(name: string): string {
  const parts = (name.includes('_') || /^[a-z0-9]+$/.test(name) ? name : snake(name)).split('_');
  return parts.map((p, i) => (i === 0 ? p : p.charAt(0).toUpperCase() + p.slice(1))).join('');
}

/** English plural of a snake_case word (the last segment), good enough for table names. */
export function plural(word: string): string {
  if (/[^aeiou]y$/.test(word)) return `${word.slice(0, -1)}ies`;
  if (/(s|x|z|ch|sh)$/.test(word)) return `${word}es`;
  return `${word}s`;
}

/** Appends a suffix unless the name already ends with it: `Billing` → `BillingPolicy`. */
export function withSuffix(name: string, suffix: string): string {
  return name.endsWith(suffix) && name !== suffix ? name : `${name}${suffix}`;
}

/** `2026_11_28_093000` in UTC, like Laravel's migration prefix. */
export function timestamp(date: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${date.getUTCFullYear()}_${p(date.getUTCMonth() + 1)}_${p(date.getUTCDate())}_${p(date.getUTCHours())}${p(date.getUTCMinutes())}${p(date.getUTCSeconds())}`;
}
