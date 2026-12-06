import { describe, expect, it } from 'vitest';
import { changeText, hasNegative, isUndoEntry, lineCountValid, recordDraft, rowKind, shownReason, topGridRows } from './replenishRecord';
import type { ReplenishChange } from '../types/cashDaily';

const zero = { yen10000: 0, yen5000: 0, yen1000: 0, yen500: 0, yen100: 0, yen50: 0, yen10: 0, yen5: 0, yen1: 0 };
const nine = (over: Record<number, number>) => [0, 0, 0, 0, 0, 0, 0, 0, 0].map((v, i) => over[i] ?? v);

describe('topGridRows（見るだけの格子）', () => {
  it('累計は符号つきのまま（マイナスを 0 に丸めない）・金額も符号つき', () => {
    const rows = topGridRows({ totals: { ...zero, yen10000: -2, yen1000: 5 }, inTotals: { ...zero, yen1000: 5 }, outTotals: { ...zero, yen10000: 2 } });
    expect(rows[0]).toMatchObject({ denom: 10000, net: -2, in: 0, out: 2, amount: -20000 });
    expect(rows[2]).toMatchObject({ denom: 1000, net: 5, in: 5, out: 0, amount: 5000 });
  });
  it('入／出の内訳が無い旧い応答は累計の符号で振り分ける', () => {
    const rows = topGridRows({ totals: { ...zero, yen10000: -2, yen1000: 5 } });
    expect(rows[0]).toMatchObject({ in: 0, out: 2 });
    expect(rows[2]).toMatchObject({ in: 5, out: 0 });
  });
  it('未読込（null）は全部 0', () => {
    expect(topGridRows(null).every(r => r.net === 0 && r.amount === 0)).toBe(true);
  });
});

describe('hasNegative', () => {
  it('応答の negative を正とする（空なら累計が負でも出さない）', () => {
    expect(hasNegative({ totals: { ...zero, yen1: -1 }, negative: [] })).toBe(false);
    expect(hasNegative({ totals: zero, negative: ['yen1'] })).toBe(true);
  });
  it('negative が無い旧い応答は累計から', () => {
    expect(hasNegative({ totals: { ...zero, yen1: -1 } })).toBe(true);
    expect(hasNegative({ totals: zero })).toBe(false);
    expect(hasNegative(null)).toBe(false);
  });
});

describe('recordDraft（送る形）', () => {
  it('取り出すは入れる欄を送らない（両替から切り替えた取り残しを送らない）', () => {
    const d = recordDraft('OUT', nine({ 2: 5 }), nine({ 0: 1 }));
    expect(d.in).toEqual(nine({}));
    expect(d.out).toEqual(nine({ 0: 1 }));
    expect(d.net).toBe(-10000);
    expect(d.imbalance).toBe(false);
  });
  it('入れるは取り出す欄を送らない', () => {
    const d = recordDraft('IN', nine({ 2: 5 }), nine({ 0: 1 }));
    expect(d.out).toEqual(nine({}));
    expect(d.net).toBe(5000);
  });
  it('両替で差があれば imbalance（止めない）・釣り合えば無し', () => {
    expect(recordDraft('EXCHANGE', nine({ 2: 9 }), nine({ 0: 1 })).imbalance).toBe(true);
    expect(recordDraft('EXCHANGE', nine({ 2: 10 }), nine({ 0: 1 })).imbalance).toBe(false);
  });
  it('両替で片側だけなら oneSided（押せない・後端も 400）。差の注意は出さない。入れる／取り出すには立たない', () => {
    const onlyIn = recordDraft('EXCHANGE', nine({ 2: 9 }), nine({}));
    expect(onlyIn.oneSided).toBe(true);
    expect(onlyIn.imbalance).toBe(false);
    expect(recordDraft('EXCHANGE', nine({}), nine({ 0: 1 })).oneSided).toBe(true);
    expect(recordDraft('EXCHANGE', nine({ 2: 9 }), nine({ 0: 1 })).oneSided).toBe(false);
    expect(recordDraft('EXCHANGE', nine({}), nine({})).oneSided).toBe(false);
    expect(recordDraft('IN', nine({ 2: 9 }), nine({})).oneSided).toBe(false);
    expect(recordDraft('OUT', nine({}), nine({ 0: 1 })).oneSided).toBe(false);
  });
  it('1 枚も無ければ empty（押せない）。負の入力は 0 に', () => {
    expect(recordDraft('IN', nine({ 0: -3 }), nine({})).empty).toBe(true);
    expect(recordDraft('EXCHANGE', nine({}), nine({})).imbalance).toBe(false);
  });
});

describe('rowKind / shownReason / lineCountValid / isUndoEntry', () => {
  it('kind があればそれ。無ければ符号: 両方＝両替・負だけ＝取り出す・それ以外＝入れる', () => {
    expect(rowKind({ kind: 'OUT', delta: { ...zero, yen1: 3 } })).toBe('OUT');
    expect(rowKind({ delta: { ...zero, yen10000: -1, yen1000: 10 } })).toBe('EXCHANGE');
    expect(rowKind({ delta: { ...zero, yen1000: -1 } })).toBe('OUT');
    expect(rowKind({ delta: { ...zero, yen1000: 1 } })).toBe('IN');
    expect(rowKind({ delta: null })).toBe('IN');
  });
  it('既定のメモは理由として出さない', () => {
    expect(shownReason('現金補充')).toBeNull();
    expect(shownReason('現金補充の累計更新')).toBeNull();
    expect(shownReason('金庫から')).toBe('金庫から');
    expect(shownReason(null)).toBeNull();
  });
  it('行の枚数は 1 以上の整数だけ', () => {
    expect(lineCountValid(1)).toBe(true);
    expect(lineCountValid(0)).toBe(false);
    expect(lineCountValid(1.5)).toBe(false);
  });
  it('取り消しそのものの行だけに印', () => {
    expect(isUndoEntry({ undoOf: 3 } as ReplenishChange)).toBe(true);
    expect(isUndoEntry({ undoOf: null } as ReplenishChange)).toBe(false);
    expect(isUndoEntry({} as ReplenishChange)).toBe(false);
  });
});

describe('changeText（② の変更 1 行）', () => {
  const base: ReplenishChange = { id: 1, at: null, by: null, depositId: 2, amount: -5000, type: 'ADD', line: null, from: null, to: null, reason: null, undone: false, undoable: true, undoOf: null };
  const rows = [{ id: 2, time: '', operator: '', amount: 0, delta: zero,
    lines: [{ line: 1, denomination: 'yen1000' as const, direction: 'IN' as const, count: 5, deleted: false, deletedAt: null, deletedBy: null }] }];
  it('記録の操作は金額', () => {
    expect(changeText(base, rows)).toEqual({ key: 'cashDaily.b2rec.change.add', vars: { amount: -5000 }, denom: null, dir: null });
    expect(changeText({ ...base, type: 'DELETE' }, rows).key).toBe('cashDaily.b2rec.change.delete');
    expect(changeText({ ...base, type: 'RESTORE' }, rows).key).toBe('cashDaily.b2rec.change.restore');
  });
  it('行の操作は今ある記録から面額と向きを引き、枚数の前後を渡す', () => {
    expect(changeText({ ...base, type: 'LINE_EDIT', line: 1, from: 5, to: 8 }, rows))
      .toEqual({ key: 'cashDaily.b2rec.change.lineEdit', vars: { from: 5, to: 8 }, denom: 1000, dir: 'IN' });
    expect(changeText({ ...base, type: 'LINE_DELETE', line: 1, from: 5 }, rows).key).toBe('cashDaily.b2rec.change.lineDelete');
  });
  it('記録が今いない（消した）なら面額なし', () => {
    expect(changeText({ ...base, type: 'LINE_RESTORE', line: 1, depositId: 99 }, rows)).toMatchObject({ denom: null, dir: null });
  });
});
