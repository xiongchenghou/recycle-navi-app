import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import {
  addSplitPart, deriveSplitParts, detachSplitHolders, moveWholeRow, newSplitPlan, setSplitGomiAt, setSplitMove,
  mergeSplitBack, setSplitParty, setSplitPayment, splitGomiAt, splitGroupOf, splitHolderGroups, splitLayout, splitPaymentOf,
  splitReturnBlock, splitReturnRows,
} from './slipSplit';

const row = (o: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), productName: '鉄', ...o });

/** 4 万の行を 2 本（銅 40 kg × ¥1,000） */
const base = [row({ productName: '銅A', grossWeight: '40', unitPrice: '1000', itemId: 11 }), row({ productName: '銅B', grossWeight: '40', unitPrice: '1000', itemId: 12 })];
const twoParts = moveWholeRow(newSplitPlan(base), 1, 1);

describe('拆単 PR-B1: 名義ごとの印紙・台帳（正本 第二節 4 条）', () => {
  it('🔴 同じ人 4 万＋4 万＝合計 8 万で印紙 1 回', () => {
    const g = splitHolderGroups(deriveSplitParts(base, twoParts));
    expect(g).toEqual([{ parts: [0, 1], party: 'SAME', total: 80000, stamp: true, cash: true }]);
  });

  it('🔴 別の人 4 万と 4 万＝それぞれ 4 万で、どちらも印紙なし', () => {
    const g = splitHolderGroups(deriveSplitParts(base, setSplitParty(twoParts, 1, 'OTHER_PERSONAL')));
    expect(g).toEqual([
      { parts: [0], party: 'SAME', total: 40000, stamp: false, cash: true },
      { parts: [1], party: 'OTHER_PERSONAL', total: 40000, stamp: false, cash: true },
    ]);
  });

  it('3 枚: 1・3 が同じ人、2 が会社 → 同じ人は 1・3 を合算', () => {
    const b3 = [...base, row({ productName: '銅C', grossWeight: '20', unitPrice: '1000' })];
    let plan = addSplitPart(moveWholeRow(newSplitPlan(b3), 1, 1));
    plan = setSplitParty(moveWholeRow(plan, 2, 2), 1, 'OTHER_CORPORATE');
    const g = splitHolderGroups(deriveSplitParts(b3, plan));
    expect(g.map(x => [x.parts, x.total, x.stamp])).toEqual([[[0, 2], 60000, true], [[1], 40000, false]]);
  });
});

describe('拆単: 印紙は現金だけ（大王 10-31 問答卡「只有现金才提」・裁定 72・後端 CashSpentService と同じ）', () => {
  /** 6 万の行 1 本＋1 万の行 1 本（別の方へ 6 万を出す形） */
  const b6 = [row({ productName: '銅A', grossWeight: '60', unitPrice: '1000' }), row({ productName: '鉄', grossWeight: '10', unitPrice: '1000' })];
  const other6 = setSplitParty(moveWholeRow(newSplitPlan(b6), 0, 1), 1, 'OTHER_CORPORATE');
  const parts6 = deriveSplitParts(b6, other6);

  it('🔴 振込 6 万の枚は印紙なし・現金 6 万の枚は印紙あり', () => {
    const transfer = setSplitPayment(other6, 1, 'TRANSFER');
    expect(splitHolderGroups(parts6, k => splitPaymentOf(transfer, k, 'CASH')).map(g => [g.total, g.stamp])).toEqual([[10000, false], [60000, false]]);
    expect(splitHolderGroups(parts6, k => splitPaymentOf(other6, k, 'CASH')).map(g => [g.total, g.stamp])).toEqual([[10000, false], [60000, true]]);
  });

  it('🔴 同じお客様の現金 4 万＋4 万は束で 8 万・印紙 1 回／元が月結なら束でも印紙なし', () => {
    const parts = deriveSplitParts(base, twoParts);
    expect(splitHolderGroups(parts, k => splitPaymentOf(twoParts, k, 'CASH'))).toEqual([{ parts: [0, 1], party: 'SAME', total: 80000, stamp: true, cash: true }]);
    expect(splitHolderGroups(parts, k => splitPaymentOf(twoParts, k, 'MONTHLY'))[0]).toMatchObject({ stamp: false, cash: false });
  });
});

describe('拆単 PR-B1: 支払とゴミ代（大王 10-31「同一客人只能一种」）', () => {
  it('🔴 同じお客様の枚には支払を書けない・別の方の枚は選べる・既定は元と同じ', () => {
    expect(setSplitPayment(twoParts, 1, 'MONTHLY')).toBe(twoParts);
    expect(splitPaymentOf(twoParts, 1, 'CASH')).toBe('CASH');
    const other = setSplitParty(twoParts, 1, 'OTHER_PERSONAL');
    expect(splitPaymentOf(other, 1, 'CASH')).toBe('CASH');
    expect(splitPaymentOf(setSplitPayment(other, 1, 'MONTHLY'), 1, 'CASH')).toBe('MONTHLY');
    expect(setSplitPayment(other, 0, 'MONTHLY')).toBe(other);
  });

  it('🔴 ゴミ代は 1 枚目か別の方の枚だけ・同じお客様へ戻すと 1 枚目へ戻り、支払も外れる', () => {
    expect(setSplitGomiAt(twoParts, 1)).toBe(twoParts);
    let plan = setSplitGomiAt(setSplitPayment(setSplitParty(twoParts, 1, 'OTHER_CORPORATE'), 1, 'TRANSFER'), 1);
    expect(splitGomiAt(plan)).toBe(1);
    plan = setSplitParty(plan, 1, 'SAME');
    expect(splitGomiAt(plan)).toBe(0);
    expect(splitPaymentOf(plan, 1, 'CASH')).toBe('CASH');
  });
});

describe('拆単 PR-B1: 確定で別の方の枚を切り離す', () => {
  it('同じお客様だけなら null（今までどおり元のタブの分け方）', () => {
    expect(detachSplitHolders({ base, plan: twoParts }, 'CASH')).toBeNull();
  });

  it('🔴 2 枚で 2 枚目が別の方 → 元のタブは 1 枚目だけの普通の表（明細 id は残る）・2 枚目は新しい行で支払・ゴミ代つき', () => {
    const plan = setSplitGomiAt(setSplitPayment(setSplitParty(setSplitMove(base, twoParts, 0, 1, 15), 1, 'OTHER_PERSONAL'), 1, 'MONTHLY'), 1);
    const r = detachSplitHolders({ base, plan }, 'CASH')!;
    expect(r.keep.split).toBeUndefined();
    expect(r.keep.items.map(it => [it.productName, it.netWeight, it.itemId])).toEqual([['銅A', '25', 11]]);
    expect(r.detached).toHaveLength(1);
    expect(r.detached[0]).toMatchObject({ part: 1, party: 'OTHER_PERSONAL', paymentMethod: 'MONTHLY', gomi: true });
    expect(r.detached[0].items.map(it => [it.productName, it.netWeight, it.itemId])).toEqual([['銅A', '15', undefined], ['銅B', '40', undefined]]);
    expect(r.gomiStays).toBe(false);
  });

  it('🔴 3 枚で 2 枚目が会社・3 枚目が同じ人 → 元のタブは 1・3 の 2 枚に分けた形のまま（行・金額は変わらない）', () => {
    const b3 = [...base, row({ productName: '銅C', grossWeight: '20', dustRate: '5', unitPrice: '1000', emptyWeight: '' })];
    let plan = addSplitPart(moveWholeRow(newSplitPlan(b3), 1, 1));
    plan = setSplitParty(setSplitMove(b3, plan, 2, 2, 9.5), 1, 'OTHER_CORPORATE');
    const before = deriveSplitParts(b3, plan);
    const r = detachSplitHolders({ base: b3, plan }, 'CASH')!;
    expect(r.detached.map(d => d.part)).toEqual([1]);
    expect(r.gomiStays).toBe(true);
    const kept = splitLayout(r.keep.split!);
    expect(kept.sizes).toEqual([2, 1]);
    expect(kept.items.map(it => [it.productName, it.netWeight, it.amount])).toEqual(
      [...before[0].rows, ...before[2].rows].map(x => [x.item.productName, x.item.netWeight, x.item.amount]));
    expect(kept.items).toEqual(r.keep.items);
  });
});

describe('拆単 B2: A 審 #1226 の宿題', () => {
  it('🔴 同じお客様へ戻すと、その枚に選んだ支払は消える', () => {
    const base = [{ productName: '鉄', grossWeight: '100', unitPrice: '50' }] as never;
    let plan = setSplitParty(newSplitPlan(base), 1, 'OTHER_PERSONAL');
    plan = setSplitPayment(plan, 1, 'TRANSFER');
    expect(splitPaymentOf(plan, 1, 'CASH')).toBe('TRANSFER');
    plan = setSplitParty(plan, 1, 'SAME');
    expect(plan.payments?.[1] ?? null).toBeNull();
    expect(splitPaymentOf(plan, 1, 'CASH')).toBe('CASH');
  });
});

describe('拆単 B2: 切り離した枚のまとまり', () => {
  const tabs = (extra: Partial<{ slipStatus: string; savedSlipId: number }> = {}) => [
    { id: 'o', slipType: 'PURCHASE' },
    { id: 'x' },
    { id: 'c3', splitOrigin: { tabId: 'o', part: 2 }, ...extra },
    { id: 'c2', splitOrigin: { tabId: 'o', part: 1 } },
  ];
  it('🔴 元のタブが 1 番・枚は part+1 の番号で並ぶ（枚のタブから引いても同じ）', () => {
    const want = { originId: 'o', slips: 3, members: [{ tabId: 'o', no: 1 }, { tabId: 'c2', no: 2 }, { tabId: 'c3', no: 3 }] };
    expect(splitGroupOf(tabs(), 'o')).toEqual(want);
    expect(splitGroupOf(tabs(), 'c3')).toEqual(want);
  });
  it('普通のタブ・元のタブを閉じた枚はまとまりにならない', () => {
    expect(splitGroupOf(tabs(), 'x')).toBeNull();
    expect(splitGroupOf([{ id: 'c2', splitOrigin: { tabId: 'gone', part: 1 } }], 'c2')).toBeNull();
    expect(splitGroupOf([{ id: 'o' }], 'o')).toBeNull();
  });
  it('🔴 印刷済みは戻せない・保存しただけの枚は買取なら戻せる（札で作廃）・販売は作廃してから', () => {
    const o = { id: 'o' };
    expect(splitReturnBlock({ id: 'c' }, o)).toBeNull();
    expect(splitReturnBlock({ id: 'c', slipStatus: 'PRINTED', savedSlipId: 9 }, o)).toBe('printed');
    expect(splitReturnBlock({ id: 'c' }, { id: 'o', slipStatus: 'PRINTED' })).toBe('printed');
    expect(splitReturnBlock({ id: 'c', savedSlipId: 9, slipStatus: 'SAVED' }, o)).toBeNull();
    expect(splitReturnBlock({ id: 'c', savedSlipId: 9, slipStatus: 'SAVED' }, { id: 'o', slipType: 'SALE' })).toBe('saved');
    expect(splitReturnBlock({ id: 'c', slipStatus: 'VOID', continuationSlips: [{ status: 'PRINTED' }] }, o)).toBe('printed');
    expect(splitReturnBlock({ id: 'c', savedSlipId: 9, slipStatus: 'SAVED', continuationSlips: [{ status: 'VOID' }] }, o)).toBeNull();
    expect(splitReturnBlock({ id: 'c', savedSlipId: 9, slipStatus: 'VOID' }, o)).toBeNull();
    expect(splitReturnBlock({ id: 'c', continuationSlips: [{ status: 'PRINTED' }] }, o)).toBe('printed');
  });
  it('🔴 同じ行へは重さを足す・別の単価は別の行・手で足した行は失わない', () => {
    const before = [row({ grossWeight: '300', unitPrice: '50', dustRate: '5' }), row({ productName: '銅', grossWeight: '10', unitPrice: '900' }), row({ productName: '' })];
    const merged = mergeSplitBack(before, [
      row({ grossWeight: '200', unitPrice: '50', dustRate: '5' }),
      row({ grossWeight: '5', unitPrice: '60', dustRate: '5' }),
      row({ grossWeight: '3', unitPrice: '50', dustRate: '0' }),
      row({ productName: 'アルミ', grossWeight: '7', unitPrice: '100' }),
    ]);
    expect(merged.map(r => [r.productName, r.grossWeight, r.unitPrice])).toEqual([
      ['鉄', '500', '50'], ['銅', '10', '900'], ['鉄', '5', '60'], ['鉄', '3', '50'], ['アルミ', '7', '100'],
    ]);
    expect(merged[0].amount).toBe('23750');
  });
  it('確認の札の行は変わった品目だけ', () => {
    const a = [row({ productName: '銅A', grossWeight: '30', unitPrice: '10' }), row({ productName: '鉄', grossWeight: '5', unitPrice: '1' })];
    const b = [row({ productName: '銅A', grossWeight: '45', unitPrice: '10' }), row({ productName: '鉄', grossWeight: '5', unitPrice: '1' })];
    expect(splitReturnRows(a, b)).toEqual([{ name: '銅A', from: 30, to: 45 }]);
  });
});
