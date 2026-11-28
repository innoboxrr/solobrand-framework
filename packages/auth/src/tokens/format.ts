/** Token format `<prefix><id>_<secret>` and the one place a token is read from a request. */

/** Longest Authorization value considered; anything longer is not one of ours. */
export const MAX_TOKEN_LENGTH = 256;

export interface ParsedToken {
  readonly id: number;
  readonly secret: string;
}

export function formatToken(prefix: string, id: number, secret: string): string {
  return `${prefix}${id}_${secret}`;
}

/** Strict parse; null for anything that is not `<prefix><positive int>_<secret>`. */
export function parseToken(plain: string, prefix: string): ParsedToken | null {
  if (plain.length > MAX_TOKEN_LENGTH || !plain.startsWith(prefix)) return null;
  const rest = plain.slice(prefix.length);
  const sep = rest.indexOf('_');
  if (sep <= 0) return null;
  const idPart = rest.slice(0, sep);
  const secret = rest.slice(sep + 1);
  if (!/^[1-9][0-9]{0,15}$/.test(idPart) || !/^[A-Za-z0-9_-]{16,}$/.test(secret)) return null;
  const id = Number(idPart);
  if (!Number.isSafeInteger(id)) return null;
  return { id, secret };
}

/**
 * The bearer credential of a request: ONLY the `Authorization: Bearer` header.
 * A token in the query string (?token=, ?access_token=) or a cookie is ignored
 * on purpose: URLs end up in logs, history and Referer headers.
 */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization');
  if (header === null || header.length > MAX_TOKEN_LENGTH + 16) return null;
  const match = /^Bearer +(\S+)$/i.exec(header.trim());
  return match?.[1] ?? null;
}
