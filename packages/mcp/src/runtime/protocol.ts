/**
 * The two eras of MCP on one endpoint (P26-22-F2, piece 1b). Since 2026-07-28 there is no
 * `initialize`: every request says its own version and capabilities in `params._meta`, and repeats
 * its version, method and tool in headers that must match. Older clients still open with
 * `initialize`. A stateless server serves both, telling them apart request by request:
 *
 *   `_meta` with a protocol version, or the modern version in the header → modern rules
 *   anything else                                                        → as before
 */

/** The versions that open with `initialize`, newest first; the first one answers a client that asks for one we do not speak. */
export const MCP_PROTOCOL_VERSIONS: readonly string[] = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
/** Per-request metadata, `server/discover`, no session and no `initialize`. */
export const MCP_MODERN_VERSION = '2026-07-28';
export const MCP_SUPPORTED_VERSIONS: readonly string[] = [MCP_MODERN_VERSION, ...MCP_PROTOCOL_VERSIONS];

export const META_VERSION = 'io.modelcontextprotocol/protocolVersion';
export const META_CAPABILITIES = 'io.modelcontextprotocol/clientCapabilities';
export const META_SERVER = 'io.modelcontextprotocol/serverInfo';

export const PARSE_ERROR = -32700;
export const INVALID_REQUEST = -32600;
export const METHOD_NOT_FOUND = -32601;
export const INVALID_PARAMS = -32602;
export const INTERNAL_ERROR = -32603;
export const HEADER_MISMATCH = -32020;
export const UNSUPPORTED_VERSION = -32022;

export interface ProtocolError {
  readonly code: number;
  readonly message: string;
  readonly data?: Readonly<Record<string, unknown>>;
}

export type Era = { readonly modern: boolean } | { readonly error: ProtocolError };

export const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** A header's value: printable ASCII as is, anything else as `=?base64?…?=` (UTF-8); null when it is neither. */
export function headerValue(raw: string): string | null {
  const encoded = /^=\?base64\?([A-Za-z0-9+/]*={0,2})\?=$/.exec(raw);
  if (encoded === null) return /^[\x20-\x7e]*$/.test(raw) ? raw : null;
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(Uint8Array.from(atob(encoded[1] ?? ''), (c) => c.charCodeAt(0)));
  } catch {
    return null;
  }
}

/** Methods whose tool, prompt or resource the headers name too. This server only has tools. */
const NAMED: ReadonlySet<string> = new Set(['tools/call']);

/**
 * Which rules a message is judged by, or why it is refused (always 400). What an intermediary read in
 * the headers must be what runs: a mismatch is never resolved in favour of either.
 */
export function eraOf(headers: Headers, message: Readonly<Record<string, unknown>>): Era {
  const params = isRecord(message['params']) ? message['params'] : {};
  const meta = isRecord(params['_meta']) ? params['_meta'] : {};
  const inBody = meta[META_VERSION];
  const inHeader = headers.get('MCP-Protocol-Version');
  const unsupported = (requested: string): Era => ({ error: { code: UNSUPPORTED_VERSION, message: 'Unsupported protocol version', data: { supported: MCP_SUPPORTED_VERSIONS, requested: requested.slice(0, 64) } } });
  const mismatch = (what: string): Era => ({ error: { code: HEADER_MISMATCH, message: `Header mismatch: ${what} is missing or does not match the body` } });

  /** What the headers name must be what runs; `needed`: they must be there. An intermediary that reads them does not tell the eras apart. */
  const misnamed = (needed: boolean): string | null => {
    const method = headers.get('Mcp-Method');
    if (method === null ? needed : method !== message['method']) return 'Mcp-Method';
    const name = headers.get('Mcp-Name');
    if (!NAMED.has(String(message['method']))) return null;
    return (name === null ? needed : headerValue(name) !== params['name']) ? 'Mcp-Name' : null;
  };
  const legacy = (): Era => {
    const wrong = misnamed(false);
    return wrong === null ? { modern: false } : mismatch(wrong);
  };

  if (inBody === undefined && inHeader !== MCP_MODERN_VERSION) return inHeader === null || MCP_PROTOCOL_VERSIONS.includes(inHeader) ? legacy() : unsupported(inHeader);
  if (typeof inBody !== 'string') return { error: { code: INVALID_PARAMS, message: `params._meta["${META_VERSION}"] is required` } };
  if (inHeader !== inBody) return mismatch('MCP-Protocol-Version');
  if (!MCP_SUPPORTED_VERSIONS.includes(inBody)) return unsupported(inBody);
  if (inBody !== MCP_MODERN_VERSION) return legacy();
  if (!isRecord(meta[META_CAPABILITIES])) return { error: { code: INVALID_PARAMS, message: `params._meta["${META_CAPABILITIES}"] is required` } };
  const wrong = misnamed(true);
  if (wrong !== null) return mismatch(wrong);
  return { modern: true };
}
