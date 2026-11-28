export type * from './contracts.js';
import { AppError, err, ok } from '@solobrand/core';
import type { FieldRules, Input, Rule, RuleSet, ValidationContext, Validated, Validator } from './contracts.js';
import { formatMessageKey } from './message-key.js';
import { BUILTINS, NUMERIC_RULES, hasOwn, ruleError } from './rules.js';

export { unique, exists, quoteIdentifier, codePointLength } from './rules.js';
export type { UniqueOptions } from './rules.js';
export { formatMessageKey, parseMessageKey, translateErrors } from './message-key.js';
export type { MessageParams, ParsedMessage } from './message-key.js';
export { messages, es, en } from './messages.js';
export { validationTokens } from './tokens.js';
export type { ValidationTokens } from './tokens.js';
export type { ValidationMessageKey } from './messages.js';

type CustomFactory = (args: readonly string[]) => Rule;

const NAME_RE = /^[a-z][a-z0-9_]*$/;

/** `'max:255'` → `{ name: 'max', args: ['255'] }`. `regex` keeps its whole pattern. */
export function parseRule(spec: string): { name: string; args: string[] } {
  const colon = spec.indexOf(':');
  const name = (colon === -1 ? spec : spec.slice(0, colon)).trim();
  if (colon === -1) return { name, args: [] };
  const rest = spec.slice(colon + 1);
  if (name === 'regex') return { name, args: [rest] };
  return { name, args: rest.split(',').map((a) => a.trim()) };
}

/** A pipe string splits on `|`; in a list, each string is ONE rule (so a regex may contain `|`). */
function specsOf(rules: FieldRules): (string | Rule)[] {
  if (typeof rules === 'string') return rules.split('|').map((s) => s.trim()).filter((s) => s !== '');
  if (!Array.isArray(rules)) throw ruleError('rules', 'expects a string or a list');
  return rules
    .map((r: string | Rule) => (typeof r === 'string' ? r.trim() : r))
    .filter((r: string | Rule) => r !== '');
}

const isBlankString = (v: unknown): boolean => typeof v === 'string' && v.trim() === '';
const isEmpty = (v: unknown): boolean =>
  v === undefined || v === null || isBlankString(v) || (Array.isArray(v) && v.length === 0);

function define(target: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
}

export function createValidator(): Validator {
  const custom = new Map<string, CustomFactory>();

  function compile(field: string, rules: FieldRules): Rule[] {
    const specs = specsOf(rules);
    const parsed = specs.map((s) => (typeof s === 'string' ? parseRule(s) : s));
    const numericField = parsed.some((p) => NUMERIC_RULES.has(p.name));
    return parsed.map((p) => {
      if (!('args' in p)) {
        if (typeof p.validate !== 'function') throw ruleError(field, 'rule object without validate()');
        return p;
      }
      const builtin = BUILTINS.get(p.name);
      if (builtin) return builtin(p.args, numericField);
      const factory = custom.get(p.name);
      if (factory) return factory(p.args);
      throw new AppError('internal', 'validation.unknown_rule', { params: { rule: p.name, field } });
    });
  }

  return {
    extend(name, factory) {
      if (!NAME_RE.test(name)) throw ruleError(name, 'rule names are lowercase identifiers');
      if (BUILTINS.has(name)) throw ruleError(name, 'cannot override a built-in rule');
      custom.set(name, factory);
    },

    async validate(input: Input, rules: RuleSet, ctxIn: Partial<ValidationContext> = {}) {
      // A hostile body may be an array, a string or null: it then has no fields.
      const source: Input =
        typeof input === 'object' && input !== null && !Array.isArray(input) ? input : {};
      const ctx: ValidationContext = {
        data: ctxIn.data ?? source,
        ...(ctxIn.lookup ? { lookup: ctxIn.lookup } : {}),
      };
      const data: Record<string, unknown> = {};
      const errors: Record<string, string[]> = {};
      let failed = false;

      for (const field of Object.keys(rules)) {
        const fieldRules = rules[field];
        if (fieldRules === undefined) continue;
        const compiled = compile(field, fieldRules);
        const has = (p: Rule['presence']): boolean => compiled.some((r) => r.presence === p);
        const required = has('required');
        const nullable = has('nullable');
        const sometimes = has('sometimes');

        const present = hasOwn(source, field) && source[field] !== undefined;
        const report = (key: string, params?: Readonly<Record<string, string | number>>): void => {
          failed = true;
          define(errors, field, [formatMessageKey(key, params)]);
        };

        if (!present) {
          if (required && !sometimes) report('validation.required');
          continue;
        }
        let value: unknown = source[field];
        if (required && isEmpty(value)) {
          report('validation.required');
          continue;
        }
        if (nullable && (value === null || isBlankString(value))) {
          define(data, field, null);
          continue;
        }

        let passed = true;
        for (const rule of compiled) {
          const outcome = await rule.validate(value, field, ctx);
          if (!outcome.ok) {
            report(outcome.messageKey, outcome.params);
            passed = false;
            break;
          }
          if ('value' in outcome) value = outcome.value;
        }
        if (passed) define(data, field, value);
      }

      if (failed) {
        return err(new AppError('validation_failed', 'validation.failed', { errors }));
      }
      const validated: Validated = { data };
      return ok(validated);
    },
  };
}
