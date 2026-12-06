import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { calculateLine } from './calculation';
import { deriveSplitParts, newSplitPlan, setSplitMove, splitLayout, splitWithSameChild } from './slipSplit';

const row = (productName: string, gross: string, unitPrice: string, extra: Partial<SlipFormItem> = {}): SlipFormItem =>
  ({ ...emptySlipFormItem(), productName, grossWeight: gross, unitPrice, ...extra });

describe('同じ方でした: 枚のまま併せる（第 20 条）', () => {
  const first = [row('銅A', '30', '1300'), row('1本線', '38', '1050'), row('鉄', '330', '52')];
  const second = [row('鉄', '120', '52'), row('銅A', '15', '1300')];

  it('各枚の行と金額は併せる前と 1 円も変わらない（同じ品目でも足さない）', () => {
    const split = splitWithSameChild(undefined, first, second);
    const parts = deriveSplitParts(split.base, split.plan);
    expect(split.plan.parties).toEqual(['SAME', 'SAME']);
    expect(parts.map(p => p.amount)).toEqual([96060, 25740]);
    expect(parts[1].rows.map(r => r.item.productName)).toEqual(['鉄', '銅A']);
    expect(splitLayout(split).sizes).toEqual([3, 2]);
  });

  it('🔴 併せた枚の行は別の伝票の行 id を持ち込まない（保存が他の伝票の行を指す）', () => {
    const split = splitWithSameChild(undefined, first, [row('鉄', '120', '52', { itemId: 77 })]);
    expect(split.base.at(-1)?.productName).toBe('鉄');
    expect(split.base.at(-1)?.itemId).toBeUndefined();
  });

  it('空行は枚に入らない', () => {
    const blank = emptySlipFormItem();
    const split = splitWithSameChild(undefined, [...first, blank], [...second, blank]);
    expect(split.base).toHaveLength(5);
  });

  it('元のタブが既に分けてあれば 3 枚目として足す（前の分け方は動かない）', () => {
    const two = splitWithSameChild(undefined, first, second);
    const three = splitWithSameChild(two, [], [row('真鍮', '10', '700')]);
    const parts = deriveSplitParts(three.base, three.plan);
    expect(three.plan.parties).toHaveLength(3);
    expect(parts.map(p => p.amount)).toEqual([96060, 25740, 7000]);
  });

  it('🔴 前に分けた行の重量引の付け先は動かない（紙の重量が変わる・A 審 #1323 変異 L2）', () => {
    const base = [row('鉄', '100', '50', { weightDeduction: '10' })];
    const moved = setSplitMove(base, newSplitPlan(base), 0, 1, 40);
    const papers = (split: { base: SlipFormItem[]; plan: ReturnType<typeof newSplitPlan> }) =>
      deriveSplitParts(split.base, split.plan).map(p => p.rows.map(r => [r.item.grossWeight, r.item.weightDeduction, p.amount]));
    const two = { base, plan: { ...moved, wdAt: [1] } };
    const before = papers(two);
    expect(before).not.toEqual(papers({ base, plan: { ...moved, wdAt: [0] } }));
    const three = splitWithSameChild(two, [], [row('真鍮', '10', '700')]);
    expect(papers(three).slice(0, 2)).toEqual(before);
    expect(deriveSplitParts(three.base, three.plan)[2].amount).toBe(7000);
  });

  it('ダストと重量引のある行も、丸ごとの枚で同じ金額になる', () => {
    const dusty = row('鉄', '126.3', '52', { dustRate: '5', weightDeduction: '1' });
    const split = splitWithSameChild(undefined, first, [dusty]);
    const parts = deriveSplitParts(split.base, split.plan);
    expect(parts[1].amount).toBe(calculateLine(126.3, 0, 5, 1, 52, true).amount);
    expect(parts[0].amount).toBe(96060);
  });
});
