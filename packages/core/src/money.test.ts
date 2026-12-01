import { describe, expect, it } from 'vitest';
import { convert, displayPrice, formatMoney, isCurrencyCode, minorUnits, money, roundPrice, type Rate } from './money.js';

const rate = (base: string, quote: string, value: number): Rate => ({ base, quote, rate_e8: Math.round(value * 1e8), asOf: '2026-12-01', source: 'ecb' });

describe('money', () => {
  it('knows each currency’s ISO 4217 exponent and checks amounts', () => {
    expect([minorUnits('MXN'), minorUnits('USD'), minorUnits('JPY'), minorUnits('CLP'), minorUnits('KWD')]).toEqual([2, 2, 0, 0, 3]);
    expect(isCurrencyCode('MXN')).toBe(true);
    expect(isCurrencyCode('mxn')).toBe(false);
    expect(money(450_000_000, 'MXN')).toEqual({ minor: 450_000_000, currency: 'MXN' });
    expect(() => money(12.5, 'MXN')).toThrow(RangeError);
    expect(() => money(1, 'PESOS')).toThrow(RangeError);
  });

  it('converts with a direct rate, its inverse, or a cross through a shared currency, in integers', () => {
    const usd = convert(money(1_745_000, 'MXN'), 'USD', [rate('USD', 'MXN', 17.45)]);
    expect(usd?.money).toEqual({ minor: 100_000, currency: 'USD' });
    expect(convert(money(100_000, 'USD'), 'MXN', [rate('USD', 'MXN', 17.45)])?.money).toEqual({ minor: 1_745_000, currency: 'MXN' });
    // MXN → USD through EUR (the ECB publishes EUR→X).
    const cross = convert(money(2_000_000, 'MXN'), 'USD', [rate('EUR', 'MXN', 20), rate('EUR', 'USD', 1.1)]);
    expect(cross?.money).toEqual({ minor: 110_000, currency: 'USD' });
    expect(cross?.rates.map((r) => r.quote)).toEqual(['MXN', 'USD']);
    // Exponents: 1,000 USD → yen (0 decimals) and → dinars (3).
    expect(convert(money(100_000, 'USD'), 'JPY', [rate('USD', 'JPY', 150.25)])?.money.minor).toBe(150_250);
    expect(convert(money(100_000, 'USD'), 'KWD', [rate('USD', 'KWD', 0.3071)])?.money.minor).toBe(307_100);
    // Half up, and no rate → null; the same currency is itself.
    expect(convert(money(1, 'USD'), 'MXN', [rate('USD', 'MXN', 0.5)])?.money.minor).toBe(1);
    expect(convert(money(100, 'USD'), 'EUR', [rate('USD', 'MXN', 17)])).toBeNull();
    expect(convert(money(100, 'USD'), 'USD', [])).toEqual({ money: { minor: 100, currency: 'USD' }, rates: [] });
  });

  it('formats in the locale, with the currency’s decimals, whole units or an approximation', () => {
    expect(formatMoney(money(450_000_000, 'MXN'), 'es-MX')).toBe('$4,500,000.00');
    expect(formatMoney(money(24_530_017, 'USD'), 'en-US', { approx: true })).toBe('≈ $245,300');
    expect(formatMoney(money(150_250, 'JPY'), 'en-US')).toBe('¥150,250');
    expect(formatMoney(money(450_000_000, 'MXN'), 'es-MX', { whole: true })).toBe('$4,500,000');
  });

  it('rounds generated prices (.99 or up to 10 / 100 units), never below the converted one', () => {
    expect(roundPrice(money(24_530_017, 'USD'), '0.99')).toEqual({ minor: 24_530_099, currency: 'USD' });
    expect(roundPrice(money(24_530_017, 'USD'), '10')).toEqual({ minor: 24_531_000, currency: 'USD' });
    expect(roundPrice(money(24_530_017, 'USD'), '100')).toEqual({ minor: 24_540_000, currency: 'USD' });
    expect(roundPrice(money(150_251, 'JPY'), '0.99')).toEqual({ minor: 150_251, currency: 'JPY' });
    expect(roundPrice(money(5, 'MXN'), 'none')).toEqual({ minor: 5, currency: 'MXN' });
  });
});

describe('displayPrice', () => {
  const rates = [rate('USD', 'MXN', 17.45)];
  it('converts for a visitor who wants another currency, keeping the original and the rate date', () => {
    expect(displayPrice(money(450_000_000, 'MXN'), 'USD', rates, 'en-US', { whole: true })).toEqual({ text: '≈ $257,880', approx: true, original: 'MX$4,500,000', asOf: '2026-12-01' });
  });
  it('shows the original when it is already in that currency or there is no rate', () => {
    expect(displayPrice(money(100_000, 'USD'), 'USD', rates, 'en-US')).toEqual({ text: '$1,000.00', approx: false, original: null, asOf: null });
    expect(displayPrice(money(100_000, 'EUR'), 'USD', rates, 'en-US')).toEqual({ text: '€1,000.00', approx: false, original: null, asOf: null });
  });
});
