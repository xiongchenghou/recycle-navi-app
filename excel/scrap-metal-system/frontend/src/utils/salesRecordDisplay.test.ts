import { describe, expect, it } from 'vitest';
import { salesDate, salesPrice, salesQuantity } from './salesRecordDisplay';

describe('read-only sales item formatting', () => {
  it('keeps recorded units and negative quantities; an empty unit is kg (kg or 本 only)', () => {
    expect(salesQuantity(3, '本', 'ja-JP')).toBe('3 本');
    expect(salesQuantity(-2.5, '本', 'ja-JP')).toBe('-2.5 本');
    expect(salesQuantity(3, undefined, 'ja-JP')).toBe('3 kg');
    expect(salesQuantity(3, '  ', 'ja-JP')).toBe('3 kg');
  });
  it('does not describe zero-quantity adjustments as missing-unit quantities', () => {
    expect(salesQuantity(0, undefined, 'ja-JP')).toBe('0');
    expect(salesQuantity(null, 'kg', 'ja-JP')).toBe('—');
  });
  it('shows the denominator of a known or unknown price without reconstructing absent prices', () => {
    expect(salesPrice(123.45, '本', 'ja-JP')).toBe('¥123.45/本');
    expect(salesPrice(100, null, 'ja-JP')).toBe('¥100.00/kg');
    expect(salesPrice(null, '本', 'ja-JP')).toBe('—');
  });
  it('shows full Japanese business dates and does not print Invalid Date', () => {
    expect(salesDate('2026-09-05T23:00:00Z', 'ja-JP')).toBe('2026/09/06');
    expect(salesDate('invalid', 'ja-JP')).toBe('—');
  });
});
