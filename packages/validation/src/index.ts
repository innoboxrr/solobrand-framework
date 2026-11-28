export type * from './contracts.js';
import { notImplemented } from '@solobrand/core';
import type { Validator } from './contracts.js';

/** Implemented by F1 (P24-56). */
export function createValidator(): Validator {
  return notImplemented('F1 validation');
}
