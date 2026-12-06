import { describe, expect, it } from 'vitest';
import { calcSlipTotals } from './calculation';

describe('販売の行別税区分（後端と同一の期待値）', () => {
  it('税抜44×1000と税込550×1を混録する', () => {
    expect(calcSlipTotals('SALE', 44000, 10, 550)).toEqual({ totalAmount: 48950, taxAmount: 4450 });
  });
  it.each([
    [44000, 0, 10, 48400, 4400], [0, 550, 10, 550, 50],
    [100, 108, 8, 216, 16], [6, 7, 8, 13, 1],
    [-5, -6, 10, -12, -2],
    [15 * 3, 0, 10, 50, 5], [0, 5 + 5 + 5, 10, 15, 1],
  ])('税抜%s 税込%s 税率%s', (excl, incl, rate, totalAmount, taxAmount) => {
    expect(calcSlipTotals('SALE', excl, rate, incl)).toEqual({ totalAmount, taxAmount });
  });
});

import { oppositeUnitPrice, priceTaxMode, splitPriceTaxAmounts } from './salePriceTax';
import { buildProductPatchPure } from './productPatch';
import { emptySlipFormItem, type Product } from '../types';
import { unitPriceExclTax, unitPriceInclTax, salesRowsToCsv } from './salesRecords';
import type { SalesRecordRow } from '../api/salesRecords';

describe('原価と下流の区分', () => {
  it('未指定は税抜、反対単価だけを小数2桁で見せる', () => {
    expect(priceTaxMode(null)).toBe('EXCL');
    expect(oppositeUnitPrice(550, 'INCL')).toBe('500.00');
    expect(oppositeUnitPrice(44, 'EXCL')).toBe('48.40');
    expect(splitPriceTaxAmounts([{ amount: '44000' }, { amount: '550', priceTaxMode: 'INCL' }]))
      .toEqual({ exclusive: 44000, inclusive: 550, inclusiveRows: 1 });
  });
  it('税込の行に税抜前回価を自動挿入しない', () => {
    const p = { id: 1, name: '鉄', unitPrice: 43, dustRate: 0 } as Product;
    const refs = new Map([['鉄', 44]]);
    expect(buildProductPatchPure(p, { ...emptySlipFormItem(), priceTaxMode: 'INCL' }, 'SALE', refs).unitPrice).toBe('');
    expect(buildProductPatchPure(p, emptySlipFormItem(), 'SALE', refs).unitPrice).toBe('44');
  });
  it('売鉄記録の現行税込原価へ再加税せず、税抜は参照換算する', () => {
    expect(unitPriceInclTax(550, 10, 'INCL')).toBe(550);
    expect(unitPriceExclTax(550, 10, 'INCL')).toBeCloseTo(500);
    expect(unitPriceInclTax(44, 10, 'EXCL')).toBeCloseTo(48.4);
    expect(unitPriceExclTax(53.9, null, 'INCL')).toBeNull();
    const csv = salesRowsToCsv([{ unitPrice: 550, taxRate: 10, priceTaxMode: 'INCL' } as SalesRecordRow]);
    expect(csv.split('\r\n')[1].split(',').slice(7, 9)).toEqual(['500.00', '550.00']);
  });
});
