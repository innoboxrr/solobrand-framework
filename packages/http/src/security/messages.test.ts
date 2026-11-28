import { createTranslator } from '@solobrand/core';
import { describe, expect, it } from 'vitest';
import { securityMessages } from './index.js';

describe('securityMessages', () => {
  it('has the same keys in es and en', () => {
    expect(Object.keys(securityMessages.es).sort()).toEqual(Object.keys(securityMessages.en).sort());
  });

  it("interpolates params with core's translator (no raw placeholders left)", () => {
    for (const locale of ['es', 'en'] as const) {
      const t = createTranslator(locale, securityMessages);
      const rate = t.t('security.rate_limited', { retryAfter: 42 });
      const size = t.t('security.payload_too_large', { max: 1024 });
      expect(rate).toContain('42');
      expect(size).toContain('1024');
      for (const text of [rate, size]) expect(text).not.toMatch(/[{}]|:\w/);
    }
  });
});
