import { describe, it, expect } from 'vitest';
import { deductionSummary, formatSignedDelta, parseWeightDeduction, planRelationChange, relationCaption } from './productRules';
import type { Product } from '../types';

const rel = (baseProductId: number, fixedDelta: number) => ({
  dependentProductId: 9, baseProductId, fixedDelta, updatedByName: '', updatedAt: null,
});

describe('productRules（固定控除 kg・関連価格）', () => {
  it('差額は符号付きで出す', () => {
    expect(formatSignedDelta(-2)).toBe('−2');
    expect(formatSignedDelta(3)).toBe('+3');
  });

  it('関連価格の説明は基準商品の名前と差額', () => {
    const products = new Map([[1, { id: 1, name: '鉄くず' } as Product]]);
    expect(relationCaption(rel(1, -2), products)).toBe('鉄くず −2');
    expect(relationCaption(rel(99, -2), products)).toBeNull();
    expect(relationCaption(undefined, products)).toBeNull();
  });

  it('ダスト列は % と kg を並べる', () => {
    expect(deductionSummary({ dustRate: 5, defaultWeightDeduction: 10 })).toBe('5% ＋10kg');
    expect(deductionSummary({ dustRate: 0, defaultWeightDeduction: 10 })).toBe('10kg');
    expect(deductionSummary({ dustRate: 5 })).toBe('5%');
    expect(deductionSummary({ dustRate: 0, defaultWeightDeduction: 0 })).toBeNull();
  });

  it('固定控除 kg: 空欄は 0、負数・文字・上限超えは不可', () => {
    expect(parseWeightDeduction('')).toBe(0);
    expect(parseWeightDeduction('10')).toBe(10);
    expect(parseWeightDeduction('2.5')).toBe(2.5);
    expect(parseWeightDeduction('-1')).toBeNull();
    expect(parseWeightDeduction('abc')).toBeNull();
    expect(parseWeightDeduction('100000')).toBeNull();
  });

  it('関連価格: 基準を空にすると既存の規則を消す／無ければ何もしない', () => {
    expect(planRelationChange(rel(1, -2), '', '')).toEqual({ kind: 'delete' });
    expect(planRelationChange(undefined, '', '')).toEqual({ kind: 'none' });
  });

  it('関連価格: 差額は整数（マイナス可・全角マイナスも受ける）、変わらなければ保存しない', () => {
    expect(planRelationChange(undefined, '1', '-2')).toEqual({ kind: 'save', baseProductId: 1, fixedDelta: -2 });
    expect(planRelationChange(undefined, '1', '−2')).toEqual({ kind: 'save', baseProductId: 1, fixedDelta: -2 });
    expect(planRelationChange(rel(1, -2), '1', '-2')).toEqual({ kind: 'none' });
    expect(planRelationChange(rel(1, -2), '1', '-3')).toEqual({ kind: 'save', baseProductId: 1, fixedDelta: -3 });
    expect(planRelationChange(undefined, '1', '')).toEqual({ kind: 'invalid' });
    expect(planRelationChange(undefined, '1', '1.5')).toEqual({ kind: 'invalid' });
  });
});
