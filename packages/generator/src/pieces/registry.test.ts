import { describe, expect, it } from 'vitest';
import { backendPieces } from './backend/index.js';
import { frontendPieces } from './frontend/index.js';
import { piecesOf, registeredPieces } from './registry.js';

describe('pieces registry', () => {
  it('registers every backend piece, then every frontend piece, with unique names', async () => {
    const pieces = await registeredPieces();
    expect(pieces).toEqual([...backendPieces, ...frontendPieces]);
    expect(frontendPieces.length).toBeGreaterThan(0);
    expect(new Set(pieces.map((p) => p.name)).size).toBe(pieces.length);
  });

  it('piecesOf picks the PieceGenerator arrays a module exports', () => {
    expect(piecesOf({ backendPieces, other: [1, 2], fn: () => 1, empty: [] })).toEqual(backendPieces);
  });
});
