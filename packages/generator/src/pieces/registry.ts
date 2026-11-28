/**
 * Where the engine finds the piece generators. Each pieces folder exports a
 * `PieceGenerator[]` from its index.ts. A folder that has not landed yet is
 * skipped (the import is guarded), so the package builds and generates with
 * whatever pieces exist; the integrator turns these into static imports.
 */
import type { PieceGenerator } from '../contracts.js';

/** Pieces folders, in the order their generators run. */
export const PIECE_MODULES = ['./backend/index.js', './frontend/index.js'] as const;

function isPiece(v: unknown): v is PieceGenerator {
  return typeof v === 'object' && v !== null && typeof (v as { name?: unknown }).name === 'string' && typeof (v as { generate?: unknown }).generate === 'function';
}

/** Every `PieceGenerator[]` a module exports, in export-name order. */
export function piecesOf(mod: Readonly<Record<string, unknown>>): PieceGenerator[] {
  const out: PieceGenerator[] = [];
  for (const key of Object.keys(mod).sort()) {
    const v = mod[key];
    if (Array.isArray(v) && v.length > 0 && v.every(isPiece)) out.push(...v);
  }
  return out;
}

function isMissingModule(e: unknown, spec: string): boolean {
  if (!(e instanceof Error)) return false;
  const folder = spec.replace(/^\.\//, '').replace(/\.js$/, '');
  if (!e.message.includes(folder)) return false;
  const code = (e as { code?: unknown }).code;
  return code === 'ERR_MODULE_NOT_FOUND' || code === 'MODULE_NOT_FOUND' || /Cannot find module|Failed to load url|Does the file exist/i.test(e.message);
}

let loaded: Promise<PieceGenerator[]> | null = null;

/** The registered pieces (loaded once). A missing folder is skipped; any other import error surfaces. */
export function registeredPieces(): Promise<PieceGenerator[]> {
  loaded ??= (async () => {
    const all: PieceGenerator[] = [];
    for (const spec of PIECE_MODULES) {
      const specifier: string = spec; // a plain string: TypeScript does not require the folder to exist yet
      try {
        all.push(...piecesOf((await import(/* @vite-ignore */ specifier)) as Record<string, unknown>));
      } catch (e) {
        if (!isMissingModule(e, spec)) throw e;
      }
    }
    return all;
  })();
  return loaded;
}
