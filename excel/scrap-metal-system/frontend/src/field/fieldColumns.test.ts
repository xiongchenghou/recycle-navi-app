import { describe, expect, it } from 'vitest';
import { fieldDeductKg, fieldDustCell } from './fieldColumns';

describe('ダストの格', () => {
  it('🔴 率: 上に 5%・下に −kg', () => {
    expect(fieldDustCell({ dustRate: '5' }, 59, null)).toEqual({ top: '5%', sub: '−59.0' });
    expect(fieldDustCell({ dustRate: '5' }, 0, null)).toEqual({ top: '5%', sub: null });
  });
  it('🔴 重さ: 上に kg・下に「kg」。下の字で見分ける', () => {
    expect(fieldDustCell({ dustRate: '1.234' }, 59, null)).toEqual({ top: '59.0', sub: 'kg' });
    expect(fieldDustCell({ dustRate: '5' }, 59, true)).toEqual({ top: '59.0', sub: 'kg' });
  });
  it('🔴 0 は書かない', () => {
    expect(fieldDustCell({ dustRate: '0' }, 0, null)).toBeNull();
    expect(fieldDustCell({ dustRate: '' }, 0, null)).toBeNull();
  });
});

describe('「▸ 引く」の格（手套版: 皮重・ダスト・重量引を 1 格に畳み、引いた合計だけ見せる）', () => {
  it('🔴 皮重＋ダスト引＋重量引の合計', () => {
    expect(fieldDeductKg({ tare: '20', deduction: '3' }, 5)).toBe(28);
    expect(fieldDeductKg({ tare: '12.3', deduction: '1' }, 5.91)).toBe(19.21);
    expect(fieldDeductKg({ tare: '0.1', deduction: '0.2' }, 0)).toBe(0.3);
  });
  it('🔴 何も引いていなければ null（「▸ 引く」のまま・0 を書かない）', () => {
    expect(fieldDeductKg({ tare: '', deduction: '' }, 0)).toBeNull();
    expect(fieldDeductKg({ tare: '0', deduction: '0' }, 0)).toBeNull();
    expect(fieldDeductKg({ tare: 'x', deduction: '' }, 0)).toBeNull();
  });
});
