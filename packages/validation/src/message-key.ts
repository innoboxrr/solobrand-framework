/**
 * `AppError.errors` is frozen as `field → string[]`, so a message's params
 * travel inside the string: `validation.max.string?max=255`. A key without
 * params is the bare key. `parseMessageKey` gives back `{ key, params }`
 * ready for `Translator.t(key, params)`.
 */
export type MessageParams = Readonly<Record<string, string | number>>;

export interface ParsedMessage {
  readonly key: string;
  readonly params: MessageParams;
}

export function formatMessageKey(key: string, params?: MessageParams): string {
  if (!params) return key;
  const names = Object.keys(params);
  if (names.length === 0) return key;
  const query = names
    .map((name) => `${encodeURIComponent(name)}=${encodeURIComponent(String(params[name]))}`)
    .join('&');
  return `${key}?${query}`;
}

export function parseMessageKey(entry: string): ParsedMessage {
  const at = entry.indexOf('?');
  if (at === -1) return { key: entry, params: {} };
  const params: Record<string, string | number> = Object.create(null) as Record<string, string | number>;
  for (const pair of entry.slice(at + 1).split('&')) {
    if (pair === '') continue;
    const eq = pair.indexOf('=');
    const rawName = eq === -1 ? pair : pair.slice(0, eq);
    const rawValue = eq === -1 ? '' : pair.slice(eq + 1);
    const name = safeDecode(rawName);
    const value = safeDecode(rawValue);
    params[name] = /^-?\d+(\.\d+)?$/.test(value) && value.length < 16 ? Number(value) : value;
  }
  return { key: entry.slice(0, at), params: { ...params } };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Renders every field's messages with a translator (`i18n.t`). */
export function translateErrors(
  errors: Readonly<Record<string, readonly string[]>>,
  t: (key: string, params?: MessageParams) => string,
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const field of Object.keys(errors)) {
    const list = errors[field] ?? [];
    Object.defineProperty(out, field, {
      value: list.map((entry) => {
        const { key, params } = parseMessageKey(entry);
        return t(key, params);
      }),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}
