import { token, type Token } from '@solobrand/core';
import type { Validator } from './contracts.js';

export interface ValidationTokens {
  /** The app's validator (bound by a provider with `lookup` on D1 for `unique`/`exists`). */
  readonly validator: Token<Validator>;
}

/** Container keys of this package. `@solobrand/http`'s `validatorToken` re-exports `validator`. */
export const validationTokens: ValidationTokens = Object.freeze({
  validator: token<Validator>('validation.validator'),
});
