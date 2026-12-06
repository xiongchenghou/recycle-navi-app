import { describe, expect, it } from 'vitest';
import type { QuantityAnalysis } from '../types';
import { matrixQuantityForUnit, matrixUnitPriceChanges, sortMatrixProducts, validMatrixPeriod } from './purchaseMatrixUnits';
const quantity = (unit: string, value: number) => ({ quantityBreakdown: { quantities: [{ unit, quantity: value }], unknownUnitRows: 0, missingDetailSlips: 0 } });
const average = (unit: string, value: number | null, count = 10) => ({ unit, quantity: count, amountWithQuantity: 100, avgUnitPrice: value });
describe('purchase matrix units', () => {
  it('sorts only a selected recorded unit, preserving ties and placing absent units last', () => {
    const totals: (QuantityAnalysis & { productName: string })[] = [{ productName: 'tires', ...quantity('本', 99999) }, { productName: 'A', ...quantity('kg', 50) },
      { productName: 'unknown' }, { productName: 'B', ...quantity('kg', 100) }, { productName: 'C', ...quantity('kg', 50) }];
    expect(sortMatrixProducts(totals.map(row => row.productName), totals, 'kg')).toEqual(['B', 'A', 'C', 'tires', 'unknown']);
    expect(matrixQuantityForUnit(totals[0], 'kg')).toBeNull();
    expect(sortMatrixProducts(['B', 'A'], totals, '')).toEqual(['B', 'A']);
  });
  it('never derives a quantity from a legacy scalar', () => {
    expect(matrixQuantityForUnit(undefined, 'kg')).toBeNull();
    expect(matrixQuantityForUnit({ quantityBreakdown: undefined }, 'kg')).toBeNull();
  });
  it('compares each unit only to itself and never converts a missing prior period to zero percent', () => {
    expect(matrixUnitPriceChanges([average('kg', 120), average('本', 30)], [average('kg', 100)]))
      .toEqual([{ unit: 'kg', delta: 20 }, { unit: '本', delta: null }]);
  });
  it.each([0, null, Number.NaN])('does not divide by an unavailable prior average %s', value => {
    expect(matrixUnitPriceChanges([average('kg', 100)], [average('kg', value)])?.[0].delta).toBeNull();
  });
  it('does not compare averages when the quantity cannot support the average', () => {
    expect(matrixUnitPriceChanges([average('kg', 100, 0)], [average('kg', 100)])?.[0].delta).toBeNull();
    expect(matrixUnitPriceChanges([average('kg', 100)], undefined)?.[0].delta).toBeNull();
  });
  it.each([['', '2026-09-01'], ['2026-02-30', '2026-09-01'], ['2026-09-02', '2026-09-01']])('rejects invalid period %s / %s', (from, to) => {
    expect(validMatrixPeriod(from, to)).toBe(false);
  });
  it('accepts an equal-day period', () => expect(validMatrixPeriod('2026-09-01', '2026-09-01')).toBe(true));
});
