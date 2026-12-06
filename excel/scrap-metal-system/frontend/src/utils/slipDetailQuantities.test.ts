import { describe, expect, it } from 'vitest';
import { detailQuantityBreakdown, detailQuantityLabel } from './slipDetailQuantities';

describe('recorded units in selected-slip detail', () => {
  it('separates kg and tires and reads net weight rather than a header scalar', () => {
    expect(detailQuantityBreakdown([{ unit: 'kg', netWeight: 100.25 }, { unit: '本', netWeight: 2 }, { unit: 'kg', netWeight: -0.25 }], 102)).toEqual({
      quantities: [{ unit: 'kg', quantity: 100 }, { unit: '本', quantity: 2 }], unknownUnitRows: 0, missingDetailSlips: 0,
    });
  });
  it('counts empty units as kg and tire names as 本 — there is no unknown class (大王 2026-10-09)', () => {
    expect(detailQuantityBreakdown([{ unit: null, netWeight: 99 }, { unit: '  ', netWeight: 7 }, { unit: ' 本 ', netWeight: 3 }, { unit: '', productName: 'タイヤ(大)', netWeight: 4 }], 113)).toEqual({
      quantities: [{ unit: 'kg', quantity: 106 }, { unit: '本', quantity: 7 }], unknownUnitRows: 0, missingDetailSlips: 0,
    });
  });
  it('does not assign a unit or an unknown warning to quantity-zero adjustments', () => {
    expect(detailQuantityBreakdown([{ unit: 'kg', netWeight: 0 }, { unit: null, netWeight: 0 }], 0)).toEqual({ quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 });
    expect(detailQuantityLabel(0, { unit: 'kg' })).toBe('—');
  });
  it('identifies a nonzero header with no details instead of trusting its old combined unit', () => {
    expect(detailQuantityBreakdown([], 25)).toEqual({ quantities: [], unknownUnitRows: 0, missingDetailSlips: 1 });
    expect(detailQuantityBreakdown(undefined, 0)?.missingDetailSlips).toBe(0);
  });
  it('uses recorded units for deduction quantities without turning them into percentages', () => {
    expect(detailQuantityLabel(2.25, { unit: 'kg' })).toBe('2.25 kg');
    expect(detailQuantityLabel(2, { unit: '本' })).toBe('2 本');
    expect(detailQuantityLabel(12.5, { unit: null })).toBe('12.5 kg')
    expect(detailQuantityLabel(4, { unit: null, productName: '廃タイヤ' })).toBe('4 本');
  });
  it('does not mutate saved details and fails closed for a malformed quantity', () => {
    const items = Object.freeze([Object.freeze({ unit: 'kg', netWeight: 2 })]);
    expect(detailQuantityBreakdown(items, 3)?.quantities).toEqual([{ unit: 'kg', quantity: 2 }]);
    expect(detailQuantityBreakdown([{ unit: 'kg', netWeight: Number.NaN }], 10)).toBeUndefined();
  });
});
