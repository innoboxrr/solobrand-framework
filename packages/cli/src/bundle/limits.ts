/** Cloudflare Workers (static assets + Workers for Platforms) limits enforced before writing the bundle. */
export const LIMITS = {
  /** Files per asset upload. */
  maxAssetFiles: 100_000,
  /** Bytes per asset file: 25 MiB. */
  maxAssetBytes: 25 * 1024 * 1024,
  /** Total Worker code (all modules, uncompressed upper bound): 64 MiB. */
  maxCodeBytes: 64 * 1024 * 1024,
} as const;

export type Limits = { readonly maxAssetFiles: number; readonly maxAssetBytes: number; readonly maxCodeBytes: number };
