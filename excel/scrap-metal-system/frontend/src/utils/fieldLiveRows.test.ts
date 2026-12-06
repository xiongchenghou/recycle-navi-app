import { describe, expect, it } from 'vitest';
import type { FieldWorkRef } from '../types';
import type { FieldSnapshot } from './fieldSharedWorkSnapshot';
import { FIELD_CHANGE_MS, fieldBusyLinesOf, fieldLineSettled, fieldRowClearable, fieldRowLive, liveFieldOverrides, mergeChangedCells, nextFieldLiveDeadline } from './fieldLiveRows';

const base: FieldWorkRef = { workId: 'w', shiftId: 's' };
function snapOf(leases: FieldSnapshot['kernel']['result']['leases'], asOf = 5_000) {
  return {
    kernel: { result: { leases, leaseAsOfMs: asOf } },
    readingSources: [
      { lineId: 'L1', readingId: 'r1' }, { lineId: 'L1', readingId: 'r2' }, { lineId: 'L2', readingId: 'r3' },
    ],
  } as unknown as FieldSnapshot;
}

describe('fieldBusyLinesOf', () => {
  it('外場（現場）の租約だけ・行の読取をまとめ・期限は残り時間でこの端末の時計へ', () => {
    const out = fieldBusyLinesOf(snapOf([
      { lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 65_000 },
      { lineId: 'L2', held: true, holderRef: 'PC', expiresAtMs: 65_000 },
      { lineId: 'L3', held: false, holderRef: null, expiresAtMs: null },
    ]), 100);
    expect(out).toEqual([{ lineId: 'L1', readingIds: ['r1', 'r2'], until: 100 + 60_000, fence: 0 }]);
  });
  it('🔴 租約の欄が無い・形が違う snapshot でも投げずに「誰も入力中でない」（札のせいで預填を止めない）', () => {
    expect(fieldBusyLinesOf({ readingSources: [] } as unknown as FieldSnapshot, 0)).toEqual([]);
    expect(fieldBusyLinesOf({ kernel: { result: {} }, readingSources: [] } as unknown as FieldSnapshot, 0)).toEqual([]);
  });
  it('期限が後端の時刻で既に過ぎた租約は入力中にしない', () => {
    expect(fieldBusyLinesOf(snapOf([{ lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 5_000 }]), 0)).toEqual([]);
  });
  it('まだ読取の無い新しい行（外場が最初の計量を入力中）も行として返す', () => {
    expect(fieldBusyLinesOf(snapOf([{ lineId: 'L9', held: true, holderRef: '現場', expiresAtMs: 6_000 }]), 0))
      .toEqual([{ lineId: 'L9', readingIds: [], until: 1_000, fence: 0 }]);
  });

  /* 🔴 本番 10-25（大王・445 赤釜 6.0kg）: 外場は記録（completeReading）して送信した後は何も触っていないのに、租約が
     自然に切れる 60 秒まで PC がその行を灰色にし「外場が入力中」を出し続けた。外場は記録した行の租約を離さない */
  const recorded = { readingId: 'r1', sourceVersion: 3, grossDecimal: '6.0', deductionDecimal: '0', unitCode: 'kg' };
  function snapWith(sources: { lineId: string; readingId: string; recordedSource: unknown }[], part: 'weighing' | 'complete' = 'weighing') {
    return {
      kernel: { result: { leases: [{ lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 65_000 }], leaseAsOfMs: 5_000 } },
      fieldState: { fieldPart: { status: part } },
      readingSources: sources,
    } as unknown as FieldSnapshot;
  }
  it('🔴 行の読取が全部記録済みなら、租約が残っていても入力中にしない（外場はもう入力していない）', () => {
    expect(fieldBusyLinesOf(snapWith([{ lineId: 'L1', readingId: 'r1', recordedSource: recorded }]), 0)).toEqual([]);
  });
  it('🔴 外場が送信済み（fieldPart complete）なら、記録前の行の租約が残っていても入力中にしない', () => {
    expect(fieldBusyLinesOf(snapWith([{ lineId: 'L1', readingId: 'r1', recordedSource: null }], 'complete'), 0)).toEqual([]);
  });
  it('🔴 同じ行に記録済みと記録前の読取が混ざっていれば、まだ入力中（全部記録済みのときだけ外す・#1102 査読）', () => {
    const mixed = snapWith([
      { lineId: 'L1', readingId: 'r1', recordedSource: recorded },
      { lineId: 'L1', readingId: 'r2', recordedSource: null },
    ]);
    expect(fieldLineSettled(mixed, 'L1')).toBe(false);
    expect(fieldBusyLinesOf(mixed, 0)).toEqual([{ lineId: 'L1', readingIds: ['r1', 'r2'], until: 60_000, fence: 0 }]);
  });
  it('記録前の読取がある行は、送信前なら今まで通り入力中', () => {
    expect(fieldBusyLinesOf(snapWith([{ lineId: 'L1', readingId: 'r1', recordedSource: null }]), 0))
      .toEqual([{ lineId: 'L1', readingIds: ['r1'], until: 60_000, fence: 0 }]);
  });
});

describe('fieldRowLive', () => {
  const field: FieldWorkRef = { ...base, busy: [{ lineId: 'L1', readingIds: ['r1'], until: 1_000, fence: 1 }], changedCells: { 'field:r2': { grossWeight: 500 } } };
  it('入力中は期限まで・その行の鍵だけ', () => {
    expect(fieldRowLive(field, 'field:r1', 999).busy).toBe(true);
    expect(fieldRowLive(field, 'field:r1', 1_000).busy).toBe(false);
    expect(fieldRowLive(field, 'field:r2', 999).busy).toBe(false);
    expect(fieldRowLive(field, undefined, 999).busy).toBe(false);
  });
  it('札を押した行（overrides）は入力中にしない', () => {
    expect(fieldRowLive({ ...field, overrides: [{ key: 'field:r1', fence: 1 }] }, 'field:r1', 10).busy).toBe(false);
  });
  it('変更の光りは数秒だけ', () => {
    expect([...fieldRowLive(field, 'field:r2', 500 + FIELD_CHANGE_MS - 1).changed]).toEqual(['grossWeight']);
    expect(fieldRowLive(field, 'field:r2', 500 + FIELD_CHANGE_MS).changed.size).toBe(0);
  });
  it('外場で削除されたタブ・外場でないタブには何も出さない', () => {
    expect(fieldRowLive({ ...field, discardedAt: 1 }, 'field:r1', 10).busy).toBe(false);
    expect(fieldRowLive(undefined, 'field:r1', 10).busy).toBe(false);
  });
});

describe('nextFieldLiveDeadline / mergeChangedCells', () => {
  it('次に見た目が変わる時刻（一番早いもの）。無ければ null', () => {
    const field: FieldWorkRef = { ...base, busy: [{ lineId: 'L1', readingIds: [], until: 9_000, fence: 1 }], changedCells: { k: { dustRate: 1_000 } } };
    expect(nextFieldLiveDeadline(field, 2_000)).toBe(1_000 + FIELD_CHANGE_MS);
    expect(nextFieldLiveDeadline(field, 5_000)).toBe(9_000);
    expect(nextFieldLiveDeadline(field, 9_000)).toBeNull();
    expect(nextFieldLiveDeadline(base, 0)).toBeNull();
  });
  it('光り終わった欄は捨て、新しい欄は今の時刻で足す', () => {
    const prev = { old: { grossWeight: 0 }, keep: { emptyWeight: 9_000 } };
    expect(mergeChangedCells(prev, { fresh: ['productName'] }, 10_000)).toEqual({
      keep: { emptyWeight: 9_000 }, fresh: { productName: 10_000 },
    });
    expect(mergeChangedCells(prev, {}, 100_000)).toBeUndefined();
  });
});

describe('#913 査読', () => {
  it('🔴 外場が入力中の行は行末の「消去」も閉じる（札を押すまで消させない）・鍵の掛かった伝票も閉じる', () => {
    const busy = { busy: true, changed: new Set<never>() };
    const idle = { busy: false, changed: new Set<never>() };
    expect(fieldRowClearable(false, busy)).toBe(false);
    expect(fieldRowClearable(false, idle)).toBe(true);
    expect(fieldRowClearable(true, idle)).toBe(false);
  });

  it('🔴 札は租約の世代（fence）ごと: 同じ世代の更新（renew）では効いたまま、離して取り直した（fence が変わった）行はまた入力中', () => {
    const at = (fence: number, until = 1_000): FieldWorkRef => ({ ...base, busy: [{ lineId: 'L1', readingIds: ['r1'], until, fence }], overrides: [{ key: 'field:r1', fence: 3 }] });
    expect(fieldRowLive(at(3), 'field:r1', 10).busy).toBe(false);
    expect(fieldRowLive(at(3, 9_000), 'field:r1', 10).busy).toBe(false);
    expect(fieldRowLive(at(5), 'field:r1', 10).busy).toBe(true);
  });

  it('🔴 古い世代の札・離した行の札は捨てる', () => {
    const overrides = [{ key: 'field:r1', fence: 3 }, { key: 'field:r2', fence: 1 }, { key: 'field:r3', fence: 2 }];
    expect(liveFieldOverrides(overrides, [
      { lineId: 'L1', readingIds: ['r1'], until: 1, fence: 3 },
      { lineId: 'L2', readingIds: ['r2'], until: 1, fence: 2 },
    ])).toEqual([{ key: 'field:r1', fence: 3 }]);
    expect(liveFieldOverrides(overrides, [])).toBeUndefined();
  });

  it('租約の世代は snapshot の行の fence から取る（読めなければ 0）', () => {
    const snap = {
      kernel: { result: { leases: [{ lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 65_000 }], leaseAsOfMs: 5_000, state: { lines: { L1: { fence: 7 } } } } },
      readingSources: [{ lineId: 'L1', readingId: 'r1' }],
    } as unknown as FieldSnapshot;
    expect(fieldBusyLinesOf(snap, 0)[0].fence).toBe(7);
    expect(fieldBusyLinesOf(snapOf([{ lineId: 'L1', held: true, holderRef: '現場', expiresAtMs: 65_000 }]), 0)[0].fence).toBe(0);
  });

  it('🔴 同じ行の別の欄が 2.4 秒以内に続けて変わっても、先の欄は自分の時刻から 2.4 秒光り続ける', () => {
    const first = mergeChangedCells(undefined, { 'field:r1': ['grossWeight'] }, 1_000);
    const second = mergeChangedCells(first, { 'field:r1': ['productName'] }, 2_000);
    const field: FieldWorkRef = { ...base, changedCells: second };
    expect([...fieldRowLive(field, 'field:r1', 2_500).changed].sort()).toEqual(['grossWeight', 'productName']);
    expect([...fieldRowLive(field, 'field:r1', 1_000 + FIELD_CHANGE_MS).changed]).toEqual(['productName']);
    expect(nextFieldLiveDeadline(field, 2_500)).toBe(1_000 + FIELD_CHANGE_MS);
    expect(nextFieldLiveDeadline(field, 1_000 + FIELD_CHANGE_MS)).toBe(2_000 + FIELD_CHANGE_MS);
    // 同じ欄がまた変われば、その欄の時刻を今へ延ばす
    expect(mergeChangedCells(second, { 'field:r1': ['grossWeight'] }, 3_000)).toEqual({ 'field:r1': { grossWeight: 3_000, productName: 2_000 } });
  });
});
