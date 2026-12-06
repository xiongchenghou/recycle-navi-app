import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { pcAddRowsOf } from './fieldPcEdit';
import { fieldHandoverRequestOf } from './fieldHandover';
import { isManualAmountItem } from './slipItemManual';

// 調整行（運賃・ダスト費の控除: 重量群・ダスト率・単価が全部 0 で金額だけある行）は PC だけの行。外場へ送らない（2.0 11-12 裁決②）。
// 送ると外場に 0 kg の行が生え、外場の人には何の行か分からない。重量が '' でも '0' でも同じ（'0' は 0 kg として送られていた）
const row = (p: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...p });
const metal = row({ productId: 11, productName: '鉄くず H2', grossWeight: '120', unitPrice: '50', amount: '6000' });
const adjust = (w: '' | '0') => row({ productId: 12, productName: '運賃', grossWeight: w, emptyWeight: w, dustRate: w, weightDeduction: w, unitPrice: '0', amount: '-3000' });

describe('調整行は外場へ送らない（PC に残る）', () => {
  it('前提: 2 つとも調整行の形', () => {
    expect(isManualAmountItem(adjust(''))).toBe(true);
    expect(isManualAmountItem(adjust('0'))).toBe(true);
  });
  it('🔴 PC で足した行の送り先（pcEdit add）: 調整行は入れず、普通の行だけ', () => {
    expect(pcAddRowsOf([metal, adjust('0'), adjust('')]).map((r) => r.index)).toEqual([0]);
  });
  it('🔴 外場へ回す: 調整行は送らない', () => {
    const req = fieldHandoverRequestOf({ plateNo: '12', items: [adjust('0'), metal, adjust('')] });
    expect(req.rowIndexes).toEqual([1]);
    expect(req.lines.map((l) => l.itemId)).toEqual(['11']);
  });
  it('重量 0 の普通の行（金額も 0）は今までどおり送る（調整行ではない）', () => {
    const zero = row({ productId: 11, productName: '鉄くず H2', grossWeight: '0', unitPrice: '50', amount: '0' });
    expect(isManualAmountItem(zero)).toBe(false);
    expect(pcAddRowsOf([zero])).toHaveLength(1);
  });
});
