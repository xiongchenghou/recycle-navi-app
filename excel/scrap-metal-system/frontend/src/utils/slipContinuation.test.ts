import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { continuationSegments, dividerRows, needsContinuationPlan, offersAddRow, showsContinuationFooter, submittableRowIndexes, subtotalRows } from './slipContinuation';

const row = (name: string): SlipFormItem => ({ ...emptySlipFormItem(), productName: name, grossWeight: '10', amount: '100' });
const rows = (n: number, blanksAt: number[] = []): SlipFormItem[] => {
  const out: SlipFormItem[] = [];
  let k = 0;
  while (k < n) {
    if (blanksAt.includes(out.length)) { out.push(emptySlipFormItem()); continue; }
    out.push(row(`品目${++k}`));
  }
  out.push(emptySlipFormItem(), emptySlipFormItem());
  return out;
};

describe('続き伝票: 表の行を後端の分け方どおりに枚へ割る', () => {
  it('7 行以下は問い合わせず 1 枚', () => {
    expect(needsContinuationPlan(rows(7))).toBe(false);
    expect(needsContinuationPlan(rows(8))).toBe(true);
    expect(continuationSegments(rows(7), null)).toEqual([{ seq: 1, count: 7, rowIndexes: [0, 1, 2, 3, 4, 5, 6] }]);
  });

  it('8 行 → 5＋3（後端の答え）: 6 行目の上に「2/2」、5 行目と 8 行目の下に小計', () => {
    const segs = continuationSegments(rows(8), [5, 3]);
    expect(segs.map(s => s.rowIndexes)).toEqual([[0, 1, 2, 3, 4], [5, 6, 7]]);
    expect([...dividerRows(segs)]).toEqual([[5, 2]]);
    expect([...subtotalRows(segs)]).toEqual([[4, 1], [7, 2]]);
  });

  it('16 行 → 6＋5＋5', () => {
    const segs = continuationSegments(rows(16), [6, 5, 5]);
    expect([...dividerRows(segs)]).toEqual([[6, 2], [11, 3]]);
  });

  it('🔴 行数が変わった直後の古い答え（合計が合わない）は使わない —— 1 枚のまま', () => {
    expect(continuationSegments(rows(9), [5, 3])).toHaveLength(1);
  });

  it('保存されない行（空行・品名だけ）は数えない —— 分隔線は保存される行に付く', () => {
    const items = rows(8, [2]);
    items[3] = { ...emptySlipFormItem(), productName: '品名だけ' };
    expect(submittableRowIndexes(items)).toHaveLength(7);
    const withGap = rows(8, [2]);
    const segs = continuationSegments(withGap, [5, 3]);
    expect(segs[1].rowIndexes[0]).toBe(6);   // 空行 1 つぶん下にずれる
  });

  it('1 枚だけなら小計行は出さない', () => {
    expect(subtotalRows(continuationSegments(rows(5), null)).size).toBe(0);
  });
});

describe('「＋ 行を追加」を出すか（見出し行・中身の条件なし）', () => {
  const pad = (items: SlipFormItem[]) => [...items, ...Array.from({ length: Math.max(0, 7 - items.length) }, emptySlipFormItem)];
  it('🔴 表が 7 行あれば中身を問わず出す（品名だけ・空でも・大王 2026-09-27 10:3x）', () => {
    const nameOnly = Array.from({ length: 7 }, () => ({ ...emptySlipFormItem(), productName: '鉄くず' }));
    expect(submittableRowIndexes(nameOnly)).toEqual([]);   // 重量が無いので保存される行は 0
    expect(offersAddRow(nameOnly)).toBe(true);
    expect(offersAddRow(pad([]))).toBe(true);
    expect(offersAddRow([...pad([]), emptySlipFormItem()])).toBe(true);
  });
  it('表の下の帯は 8 行目が在るときだけ（7 行の表は 1 画面に収める）', () => {
    expect(showsContinuationFooter(pad(rows(7).slice(0, 7)))).toBe(false);
    expect(showsContinuationFooter([...pad([]), emptySlipFormItem()])).toBe(true);
  });
});

describe('タブの束（紙の順）', () => {
  it('保存前は空・1 枚目の後に続きを seq の順で', async () => {
    const { groupSlipsOfTab } = await import('./slipContinuation');
    expect(groupSlipsOfTab({ savedSlipId: null, savedSlipNo: null, continuationSlips: [] })).toEqual([]);
    const refs = [3, 2].map(seq => ({ seq, slipId: 90 + seq, slipNo: 1000 + seq, status: 'SAVED', itemIds: [], totalAmount: 0, taxAmount: 0, deductionAmount: 0 }));
    expect(groupSlipsOfTab({ savedSlipId: 87, savedSlipNo: 1001, continuationSlips: refs }).map(g => g.id)).toEqual([87, 92, 93]);
  });
});
