/**
 * Where the engine finds the piece generators: each pieces folder exports a
 * `PieceGenerator[]` from its index.ts, imported here statically. Order is
 * the order they run (backend, then frontend); the engine sorts files by path.
 */
import type { PieceGenerator } from '../contracts.js';
import { backendPieces } from './backend/index.js';
import { frontendPieces } from './frontend/index.js';

/** Pieces folders, in the order their generators run. */
export const PIECE_MODULES = ['./backend/index.js', './frontend/index.js'] as const;

function isPiece(v: unknown): v is PieceGenerator {
  return typeof v === 'object' && v !== null && typeof (v as { name?: unknown }).name === 'string' && typeof (v as { generate?: unknown }).generate === 'function';
}

/** Every `PieceGenerator[]` a module exports, in export-name order (for plugins loaded at runtime). */
export function piecesOf(mod: Readonly<Record<string, unknown>>): PieceGenerator[] {
  const out: PieceGenerator[] = [];
  for (const key of Object.keys(mod).sort()) {
    const v = mod[key];
    if (Array.isArray(v) && v.length > 0 && v.every(isPiece)) out.push(...v);
  }
  return out;
}

const REGISTERED: readonly PieceGenerator[] = [...backendPieces, ...frontendPieces];

/** The registered pieces: backend, then frontend. Two pieces with one name is a bug, caught at load. */
export function registeredPieces(): Promise<PieceGenerator[]> {
  const names = new Set<string>();
  for (const p of REGISTERED) {
    if (names.has(p.name)) return Promise.reject(new Error(`duplicate piece name "${p.name}"`));
    names.add(p.name);
  }
  return Promise.resolve([...REGISTERED]);
}
