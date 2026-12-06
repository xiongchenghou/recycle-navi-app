import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { addSplitPart, deriveSplitParts, moveWholeRow, newSplitPlan, setSplitMove, setSplitParty, splitAmountDiff, splitHolderGroups } from './slipSplit';

const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), productName: '鉄', ...o });
const yen = (amount: number, name = '銅') => row({ productName: name, grossWeight: '1', unitPrice: String(amount) });
const groupsOf = (base: SlipFormItem[], plan: ReturnType<typeof newSplitPlan>) =>
  splitHolderGroups(deriveSplitParts(base, plan)).map(g => ({ parts: g.parts, total: g.total, stamp: g.stamp }));

describe('拆単の金額: 同じ名義の合計と印紙の境目', () => {
  it('🔴 同じ名義は合計で判断: 49,995＋5＝5 万で印紙 1 回・49,990＋5 は印紙なし', () => {
    const at = [yen(49995), yen(5)];
    expect(groupsOf(at, moveWholeRow(newSplitPlan(at), 1, 1))).toEqual([{ parts: [0, 1], total: 50000, stamp: true }]);
    const under = [yen(49990), yen(5)];
    expect(groupsOf(under, moveWholeRow(newSplitPlan(under), 1, 1))).toEqual([{ parts: [0, 1], total: 49995, stamp: false }]);
  });

  it('🔴 3 枚で 1・3 が同じ名義: 間に別の名義があっても 1・3 を足す（別の名義の分は足さない）', () => {
    const base = [yen(30000), yen(40000), yen(20000)];
    let plan = moveWholeRow(addSplitPart(moveWholeRow(newSplitPlan(base), 1, 1)), 2, 2);
    plan = setSplitParty(plan, 1, 'OTHER_PERSONAL');
    expect(groupsOf(base, plan)).toEqual([
      { parts: [0, 2], total: 50000, stamp: true },
      { parts: [1], total: 40000, stamp: false },
    ]);
  });
});

describe('拆単の金額: 名義を変える', () => {
  const base = [yen(30000), yen(30000)];
  const two = moveWholeRow(newSplitPlan(base), 1, 1);

  it('🔴 別の名義へ変えると印紙が消え、戻すと元の判断へ戻る（枚の金額は 1 円も変わらない）', () => {
    const other = setSplitParty(two, 1, 'OTHER_CORPORATE');
    expect(groupsOf(base, two)).toEqual([{ parts: [0, 1], total: 60000, stamp: true }]);
    expect(groupsOf(base, other)).toEqual([{ parts: [0], total: 30000, stamp: false }, { parts: [1], total: 30000, stamp: false }]);
    expect(groupsOf(base, setSplitParty(other, 1, 'SAME'))).toEqual(groupsOf(base, two));
    expect(deriveSplitParts(base, other).map(p => p.amount)).toEqual(deriveSplitParts(base, two).map(p => p.amount));
  });

  it('🔴 別の名義同士は同じ種類でも足さない（知らない人同士の合計にしない）', () => {
    const three = [yen(30000), yen(30000), yen(30000)];
    let plan = moveWholeRow(addSplitPart(moveWholeRow(newSplitPlan(three), 1, 1)), 2, 2);
    plan = setSplitParty(setSplitParty(plan, 1, 'OTHER_PERSONAL'), 2, 'OTHER_PERSONAL');
    expect(groupsOf(three, plan).map(g => g.total)).toEqual([30000, 30000, 30000]);
    expect(groupsOf(three, plan).some(g => g.stamp)).toBe(false);
  });
});

describe('拆単の金額: 最後の 1 人だけ残る', () => {
  it('🔴 1 枚目の行を全部動かすと、残った人の金額だけで判断する（空の枚を数えない）', () => {
    const base = [yen(60000)];
    expect(groupsOf(base, moveWholeRow(newSplitPlan(base), 0, 1))).toEqual([{ parts: [1], total: 60000, stamp: true }]);
  });

  it('🔴 別の名義の枚が空なら名義のまとまりにならない', () => {
    const base = [yen(30000)];
    const plan = setSplitParty(newSplitPlan(base), 1, 'OTHER_PERSONAL');
    expect(groupsOf(base, plan)).toEqual([{ parts: [0], total: 30000, stamp: false }]);
  });
});

describe('拆単の金額: 1 枚目は元の枚', () => {
  it('🔴 1 枚目は札が何であっても元の名義に数える（印紙が別の名義へ逃げない）', () => {
    const base = [yen(49995), yen(5, '鉄')];
    const moved = moveWholeRow(newSplitPlan(base), 1, 1);
    const groups = groupsOf(base, { ...moved, parties: ['OTHER_PERSONAL', 'SAME'] });
    expect(groups).toEqual([{ parts: [0, 1], total: 50000, stamp: true }]);
  });

  it('🔴 皮重と元の行の印は 1 枚目だけに残り、移した枚は皮重なしの新しい行になる', () => {
    const base = [row({ itemId: 7, clientItemKey: 'k7', grossWeight: '120', emptyWeight: '20', unitPrice: '50' })];
    const [first, second] = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 40));
    expect(first.rows[0].item).toMatchObject({ itemId: 7, clientItemKey: 'k7', grossWeight: '80', emptyWeight: '20' });
    expect(second.rows[0].item).toMatchObject({ grossWeight: '40', emptyWeight: '' });
    expect(second.rows[0].item.itemId).toBeUndefined();
    expect(second.rows[0].item.clientItemKey).toBeUndefined();
  });
});

describe('拆単の金額: 尾数は元の枚に残る', () => {
  const grossOf = (base: SlipFormItem[], plan: ReturnType<typeof newSplitPlan>) =>
    deriveSplitParts(base, plan).map(p => p.rows.map(r => r.item.grossWeight)[0]);

  it('🔴 小数の重量を動かしても尾数は元の枚に残り、浮動小数の屑が出ない', () => {
    const base = [row({ grossWeight: '100.1', unitPrice: '50' })];
    const two = setSplitMove(base, newSplitPlan(base), 0, 1, 33.3);
    expect(grossOf(base, two)).toEqual(['66.8', '33.3']);
    const three = setSplitMove(base, addSplitPart(two), 0, 2, 33.3);
    expect(grossOf(base, three)).toEqual(['33.5', '33.3', '33.3']);
  });

  it('🔴 枚の切り捨ての差は数字のまま（どの枚にも足さない）・全量を動かせば差は出ない', () => {
    const base = [row({ grossWeight: '100.1', unitPrice: '33.3' })];
    const whole = Math.floor(100.1 * 33.3);
    const parts = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 33.3), false);
    expect(parts.map(p => p.amount)).toEqual([Math.floor(66.8 * 33.3), Math.floor(33.3 * 33.3)]);
    expect(splitAmountDiff(base, parts, false)).toBe(parts[0].amount + parts[1].amount - whole);
    const moved = deriveSplitParts(base, moveWholeRow(newSplitPlan(base), 0, 1), false);
    expect(moved[1].amount).toBe(whole);
    expect(splitAmountDiff(base, moved, false)).toBe(0);
  });

  it('🔴 同じ行を割っても、割らない行の金額は 1 円も変わらない', () => {
    const base = [row({ grossWeight: '100.1', unitPrice: '33.3' }), yen(7775, '真鍮')];
    const parts = deriveSplitParts(base, setSplitMove(base, newSplitPlan(base), 0, 1, 33.3));
    const brass = parts.flatMap(p => p.rows).filter(r => r.item.productName === '真鍮');
    expect(brass.map(r => Number(r.item.amount))).toEqual([7775]);
  });
});
