import type { D1Like } from './rate-limit.js';

/** Compile-time proof that a real D1 binding fits the store's interface. */
export type D1DatabaseFitsStore = D1Database extends D1Like ? true : never;
const proof: D1DatabaseFitsStore = true;
void proof;
