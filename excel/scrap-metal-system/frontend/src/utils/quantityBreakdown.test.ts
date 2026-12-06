import { describe, expect, it } from 'vitest';
import type { QuantityBreakdown } from '../types';
import { completeQuantityBreakdown, mergeQuantityBreakdowns, quantityComparisonRows, validQuantityBreakdown } from './quantityBreakdown';
const q = (unit: string, quantity: number, unknownUnitRows = 0, missingDetailSlips = 0): QuantityBreakdown => ({ quantities: [{ unit, quantity }], unknownUnitRows, missingDetailSlips });
describe('recorded-unit aggregate contract', () => {
  it('combines only matching units and preserves unknown counts separately', () => {
    expect(mergeQuantityBreakdowns([q('kg', 100, 2), q('本', 3), q('kg', 20, 0, 1)])).toEqual({ quantities: [{ unit: 'kg', quantity: 120 }, { unit: '本', quantity: 3 }], unknownUnitRows: 2, missingDetailSlips: 1 });
  });
  it('does not treat a missing old backend field as zero or kg', () => {
    expect(mergeQuantityBreakdowns([q('本', 3), undefined])).toBeUndefined();
    expect(validQuantityBreakdown(undefined)).toBe(false);
  });
  it('keeps unit order identical when product/API rows arrive in a different order', () => {
    const reversed = { ...q('本', 3), quantities: [{ unit: '本', quantity: 3 }, { unit: 'kg', quantity: 32 }] };
    expect(quantityComparisonRows(reversed).map(row => row.unit)).toEqual(['kg', '本']);
    expect(mergeQuantityBreakdowns([q('本', 3), q('kg', 32)])?.quantities.map(row => row.unit)).toEqual(['kg', '本']);
  });
  it.each([q('', 1), q('kg', NaN), q('kg', Infinity), q('kg', 1, -1), q('kg', 1, 0, 0.5)])('rejects an incomplete or malformed contract %j', value => {
    expect(validQuantityBreakdown(value)).toBe(false);
  });
  it('an empty complete response is zero, without inventing a unit', () => {
    expect(mergeQuantityBreakdowns([])).toEqual({ quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 });
  });
  it('compares only same units including a unit that dropped to zero', () => {
    const current = q('kg', 100); const previous = { ...q('kg', 60), quantities: [{ unit: 'kg', quantity: 60 }, { unit: '本', quantity: 3 }] };
    expect(quantityComparisonRows(current, previous)).toEqual([{ unit: 'kg', quantity: 100, delta: 40 }, { unit: '本', quantity: 0, delta: -3 }]);
  });
  it.each([q('kg', 100, 0, 1), undefined])('does not compare a partial or missing period', partial => {
    expect(completeQuantityBreakdown(partial)).toBe(false);
    expect(quantityComparisonRows(q('本', 3), partial)[0].delta).toBeNull();
  });
});
