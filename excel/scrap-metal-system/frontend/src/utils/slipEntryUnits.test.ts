import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { compactEntryUnit, entryColumnTotals, entryGrossTotals, entryItemUnit, entryQuantityTotals, entryTableUnit, formatEntryTotals, formatEntryTotalsBare, withEntryUnit } from './slipEntryUnits';

const products = Object.freeze([
  Object.freeze({ name: '鉄', unit: 'kg' }),
  Object.freeze({ name: '銅', unit: 'kg' }),
  Object.freeze({ name: 'タイヤ', unit: '本' }),
  Object.freeze({ name: '容器', unit: '個' }),
]);
const row = (productName: string, netWeight = '', fields: Partial<SlipFormItem> = {}): SlipFormItem => ({
  ...emptySlipFormItem(), productName, netWeight, ...fields,
});

describe('entry unit presentation uses the existing product-name source', () => {
  it('resolves kg and count units without treating a free-entered name as a known product', () => {
    expect(entryItemUnit(row('タイヤ'), products)).toBe('本');
    expect(entryItemUnit(row('鉄'), products)).toBe('kg');
    expect(entryItemUnit(row('未登録品'), products)).toBe('kg');
    expect(entryItemUnit(row(''), products)).toBe('kg');
    expect(entryItemUnit(row('単位なし'), [{ name: '単位なし', unit: '' }])).toBe('kg');
  });

  it('keeps a shared unit only when populated rows agree and ignores empty spare rows', () => {
    expect(entryTableUnit([row('鉄'), row('銅'), row('')], products)).toBe('kg');
    expect(entryTableUnit([row('タイヤ', '20'), row('')], products)).toBe('本');
    expect(entryTableUnit([row('鉄', '160'), row('タイヤ', '2')], products)).toBeNull();
    expect(entryTableUnit([row('タイヤ', '2'), row('', '', { grossWeight: '5' })], products)).toBeNull();
    expect(entryTableUnit([row('')], products)).toBe('kg');
  });

  it('reuses labels without changing tax wording or percent units', () => {
    expect(withEntryUnit('単価（¥/kg）税込', '本')).toBe('単価（¥/本）税込');
    expect(withEntryUnit('皮重（kg）', '本')).toBe('皮重（本）');
    expect(withEntryUnit('% → 引 kg', '')).toBe('% → 引 ');
    expect(withEntryUnit('ダスト率（%）', '本')).toBe('ダスト率（%）');
    expect(withEntryUnit('kg', '$&')).toBe('$&');
  });

  it('keeps standard units within the existing clear band and sends long units below the control', () => {
    for (const unit of ['kg', '本', '個', '台']) expect(compactEntryUnit(unit)).toBe(true);
    for (const unit of ['梱包ケース', 'ケース単位', 'pieces']) expect(compactEntryUnit(unit)).toBe(false);
  });
});

describe('display quantities grouped by unit', () => {
  it('omits empty and amount-only rows instead of inventing a quantity', () => {
    expect(entryQuantityTotals([row(''), row('運賃', '', { amount: '-3000' })], products)).toEqual([]);
  });

  it('adds only matching units in first-appearance order without changing input data', () => {
    const items = Object.freeze([
      Object.freeze(row('タイヤ', '2')),
      Object.freeze(row('鉄', '100.5')),
      Object.freeze(row('銅', '59.5')),
      Object.freeze(row('タイヤ', '3')),
      Object.freeze(row('容器', '4')),
    ]);
    expect(entryQuantityTotals(items, products)).toEqual([
      { unit: '本', quantity: 5 }, { unit: 'kg', quantity: 160 }, { unit: '個', quantity: 4 },
    ]);
    expect(items[0].netWeight).toBe('2');
    expect(items[2].netWeight).toBe('59.5');
  });

  it('reads net quantity after deductions, including direct-net rows whose gross is zero', () => {
    expect(entryQuantityTotals([
      row('タイヤ', '20', { grossWeight: '25', emptyWeight: '5' }),
      row('鉄', '160', { grossWeight: '0' }),
    ], products)).toEqual([{ unit: '本', quantity: 20 }, { unit: 'kg', quantity: 160 }]);
  });

  it('preserves explicit zero and signed finite values rather than clamping or dropping them', () => {
    expect(entryQuantityTotals([row('タイヤ', '0'), row('鉄', '-3.5'), row('銅', '1.5')], products))
      .toEqual([{ unit: '本', quantity: 0 }, { unit: 'kg', quantity: -2 }]);
  });

  it('does not emit nonfinite or malformed quantities, including an overflowing invalid sum', () => {
    expect(entryQuantityTotals([
      row('タイヤ', 'NaN'), row('タイヤ', 'Infinity'), row('鉄', '-Infinity'), row('鉄', '2oops'),
      row('鉄', '  '), row('容器', '2'),
    ], products)).toEqual([{ unit: '個', quantity: 2 }]);
    expect(entryQuantityTotals([row('鉄', '1e308'), row('銅', '1e308')], products)).toEqual([]);
  });

  it('uses kg fallback for an unknown entry while keeping count units separate', () => {
    expect(entryQuantityTotals([row('未登録品', '3'), row('タイヤ', '2.5')], products))
      .toEqual([{ unit: 'kg', quantity: 3 }, { unit: '本', quantity: 2.5 }]);
  });
});

describe('entry unit follows the same snapshot rule as the paper and the OCR detail (#691 P2)', () => {
  it('a saved tyre row with no recorded unit shows 本, like the printed slip', () => {
    expect(entryItemUnit(row('タイヤ', '4', { itemId: 7, unit: '' }), products)).toBe('本');
    expect(entryItemUnit(row('軽トラタイヤ', '4', { itemId: 7, unit: undefined }), [])).toBe('本');
    expect(entryItemUnit(row('タイヤ', '4', { itemId: 7, unit: '　' }), products)).toBe('本');
  });

  it('a saved row keeps its recorded unit even when the master changed afterwards', () => {
    expect(entryItemUnit(row('タイヤ', '160', { itemId: 7, unit: 'kg' }), products)).toBe('kg');
    expect(entryItemUnit(row('鉄', '160', { itemId: 7, unit: '' }), products)).toBe('kg');
  });

  it('a new tyre row whose master has no unit also shows 本', () => {
    expect(entryItemUnit(row('タイヤ'), [{ name: 'タイヤ', unit: '' }])).toBe('本');
  });

  it('headings and totals see the saved tyre row as 本, not kg', () => {
    const saved = row('タイヤ', '4', { itemId: 7, unit: '' });
    expect(entryTableUnit([saved], products)).toBe('本');
    expect(entryQuantityTotals([row('鉄', '100', { itemId: 6, unit: 'kg' }), saved], products))
      .toEqual([{ unit: 'kg', quantity: 100 }, { unit: '本', quantity: 4 }]);
  });
});

describe('合計行の総重量（新しい配置・裁定 287〔仮番〕）', () => {
  it('総重量を単位ごとに足す。総重量が空の行（正味だけ直接入れた行）は足さない', () => {
    const items = [
      row('鉄', '950', { grossWeight: '1200' }),
      row('銅', '170', { grossWeight: '177.5' }),
      row('鉄', '30'),
      row('タイヤ', '3', { grossWeight: '3' }),
    ];
    expect(entryGrossTotals(items, products)).toEqual([{ unit: 'kg', quantity: 1377.5 }, { unit: '本', quantity: 3 }]);
    expect(entryQuantityTotals(items, products)).toEqual([{ unit: 'kg', quantity: 1150 }, { unit: '本', quantity: 3 }]);
  });

  it('字は「1,377.5 kg · 3 本」。kg は小数 1 桁を必ず出す・空なら 0.0 kg', () => {
    expect(formatEntryTotals([{ unit: 'kg', quantity: 1377.5 }, { unit: '本', quantity: 3 }])).toBe('1,377.5 kg · 3 本');
    expect(formatEntryTotals([{ unit: 'kg', quantity: 1200 }])).toBe('1,200.0 kg');
    expect(formatEntryTotals([])).toBe('0.0 kg');
  });
});

describe('合計行の数（新しい配置・D 稿 v2 ①）', () => {
  it('表の単位が 1 つなら数だけ（kg は小数 1 桁）。空は 0.0', () => {
    expect(formatEntryTotalsBare([{ unit: 'kg', quantity: 1377.5 }], 'kg')).toBe('1,377.5');
    expect(formatEntryTotalsBare([], 'kg')).toBe('0.0');
    expect(formatEntryTotalsBare([{ unit: '本', quantity: 3 }], '本')).toBe('3');
  });
  it('単位が混ざる表（見出しに単位が無い）は単位つきのまま。違う単位の数を裸で並べない', () => {
    const mixed = [{ unit: 'kg', quantity: 120 }, { unit: '本', quantity: 3 }];
    expect(formatEntryTotalsBare(mixed, null)).toBe(formatEntryTotals(mixed));
    expect(formatEntryTotalsBare([{ unit: '本', quantity: 3 }], 'kg')).toBe('3 本');
  });
  it('皮重・ダスト引・重量引も列ごとに単位別に足す（空の欄は足さない）', () => {
    const items = [
      row('鉄', '', { emptyWeight: '200', dustDeduction: '12.5', weightDeduction: '3' }),
      row('銅', '', { emptyWeight: '50' }),
      row(''),
    ];
    expect(entryColumnTotals(items, products, 'emptyWeight')).toEqual([{ unit: 'kg', quantity: 250 }]);
    expect(entryColumnTotals(items, products, 'dustDeduction')).toEqual([{ unit: 'kg', quantity: 12.5 }]);
    expect(entryColumnTotals(items, products, 'weightDeduction')).toEqual([{ unit: 'kg', quantity: 3 }]);
  });
});
