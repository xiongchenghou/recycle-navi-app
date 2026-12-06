import { describe, expect, it } from 'vitest';
import {
  advancedLinesOf, fieldReadingIdOf, fieldWriteIndexOf, mergeLineState, nextClientSeq, overlayOwnCells, sameAsRecorded, staleLineRejection, writeInputsOf, type FieldWriteIndex,
} from './fieldWriteBack';
import { emptySlipFormItem, type SlipFormItem } from '../types';
import { decodeFieldSnapshot } from './fieldSharedWorkSnapshot';
import { snapshotFixture } from './fieldSharedWorkSnapshot.fixtures';

const row = (over: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), clientItemKey: 'field:r1', productId: 7, grossWeight: '100', ...over });

describe('writeInputsOf', () => {
  it('外場の 5 欄を後端の十進の形へ（空は 0・末尾の点は落とす）', () => {
    expect(writeInputsOf(row({ emptyWeight: '', dustRate: '', weightDeduction: '2.' })))
      .toEqual({ itemId: '7', weight: '100', deductionWeight: '2', tareWeight: '0', dustRate: '0' });
    expect(writeInputsOf(row({ emptyWeight: '10', dustRate: '5', weightDeduction: '1.5' })))
      .toEqual({ itemId: '7', weight: '100', deductionWeight: '1.5', tareWeight: '10', dustRate: '5' });
  });
  it.each([
    ['品目が無い', { productId: undefined }],
    ['品目 ID が 0', { productId: 0 }],
    ['皮重＝総重量で率が 100 超（正味 0 でも率は止める・変異 B4）', { emptyWeight: '100', dustRate: '101' }],
    ['ダスト引を入れると正味が負（変異 B6）', { dustRate: '10', weightDeduction: '95' }],
    ['総重量が空', { grossWeight: '' }],
    ['数字でない', { grossWeight: '1e3' }],
    ['負', { weightDeduction: '-1' }],
    ['上限超え', { grossWeight: '100000' }],
    ['率が 100 超', { dustRate: '101' }],
    ['皮重が総重量より重い', { emptyWeight: '120' }],
    ['正味が負', { weightDeduction: '101' }],
  ])('送れない形は null（%s）', (_name, over) => {
    expect(writeInputsOf(row(over as Partial<SlipFormItem>))).toBeNull();
  });
  it('正味がちょうど 0 は送れる（ダスト引は 2 桁で丸める）', () => {
    expect(writeInputsOf(row({ grossWeight: '100', dustRate: '10', weightDeduction: '90' }))).not.toBeNull();
  });
});

describe('sameAsRecorded', () => {
  const rec = { itemId: '7', unitCode: 'kg', weight: '100.0', deductionWeight: '0', tareWeight: '0', dustRate: '0.00' };
  it('数として同じなら同じ（書き方の違いは送らない）', () => {
    expect(sameAsRecorded({ itemId: '7', weight: '100', deductionWeight: '0', tareWeight: '0', dustRate: '0' }, rec)).toBe(true);
  });
  it('どれか 1 欄でも違えば違う・記録が無ければ違う', () => {
    expect(sameAsRecorded({ itemId: '8', weight: '100', deductionWeight: '0', tareWeight: '0', dustRate: '0' }, rec)).toBe(false);
    expect(sameAsRecorded({ itemId: '7', weight: '100', deductionWeight: '0', tareWeight: '0', dustRate: '1' }, rec)).toBe(false);
    expect(sameAsRecorded({ itemId: '7', weight: '100', deductionWeight: '0', tareWeight: '0', dustRate: '0' }, undefined)).toBe(false);
  });
});

describe('品名なしの記録（裁定 141）', () => {
  it('記録元の productId null は帳簿で itemId ""（null を持ち込まない）・PC が品名を選べば「違う」＝一度だけ書き戻す', () => {
    const packet = snapshotFixture();
    Object.assign(packet.result.readingSources[0].recordedSource as object, { productId: null, masterRevision: '0'.repeat(64) });
    const rec = fieldWriteIndexOf(decodeFieldSnapshot(packet)).recorded.get('reading A');
    expect(rec?.itemId).toBe('');
    expect(sameAsRecorded({ itemId: '7', weight: rec!.weight, deductionWeight: rec!.deductionWeight, tareWeight: rec!.tareWeight, dustRate: rec!.dustRate }, rec)).toBe(false);
  });
});

describe('その他', () => {
  it('外場の行だけ読取 ID を持つ', () => {
    expect(fieldReadingIdOf(row({}))).toBe('r1');
    expect(fieldReadingIdOf(row({ clientItemKey: 'pc-1' }))).toBeNull();
    expect(fieldReadingIdOf(undefined)).toBeNull();
  });
  it('🔴 snapshot が自分の書き込みより古くても、版を戻さない', () => {
    const mine = { version: 9, fence: 4, pendingContext: null };
    expect(mergeLineState(mine, { version: 7, fence: 3 })).toBe(mine);
    expect(mergeLineState(mine, { version: 10, fence: 5 })).toEqual({ version: 10, fence: 5, pendingContext: null });
  });
  it('同じ版の答えは柵と租約を取り込む・租約を言わない答えは前の租約を残す（変異 B12/B13）', () => {
    const ctx = { leaseId: 'L' } as never;
    const mine = { version: 9, fence: 4, pendingContext: ctx };
    expect(mergeLineState(mine, { version: 9, fence: 5, pendingContext: null })).toEqual({ version: 9, fence: 5, pendingContext: null });
    expect(mergeLineState(mine, { version: 10, fence: 5 }).pendingContext).toBe(ctx);
  });
  it('帳簿: 皮重・率の無い（5 欄以前の）記録は 0・作業が閉じていれば open は偽（変異 B11/B17）', () => {
    const idx = fieldWriteIndexOf(decodeFieldSnapshot(snapshotFixture()));
    expect(idx.open).toBe(true);
    expect(idx.recorded.get('reading A')).toMatchObject({ tareWeight: '0', dustRate: '0' });
    const packet = snapshotFixture();
    const r = packet.result as unknown as { kernel: { result: { state: { lifecycle: string }; summary: { lifecycle: string } } } };
    r.kernel.result.state.lifecycle = 'reviewing';
    r.kernel.result.summary.lifecycle = 'reviewing';
    expect(fieldWriteIndexOf(decodeFieldSnapshot(packet)).open).toBe(false);
  });
  it('clientSeq は同じ瞬間に何度呼んでも重ならず、安全な整数に収まる', () => {
    const now = Date.now();
    const seqs = Array.from({ length: 50 }, () => nextClientSeq(now));
    expect(new Set(seqs).size).toBe(50);
    expect(seqs.every(Number.isSafeInteger)).toBe(true);
  });
});

describe('版ずれの後の送り直し（#917 査読）', () => {
  const idx = (epoch: number, lines: Record<string, number>): FieldWriteIndex => ({
    epoch, open: true, readingLine: new Map(), recorded: new Map(), settled: new Set(),
    lines: new Map(Object.entries(lines).map(([id, v]) => [id, { version: v, fence: 1, pendingContext: null }])),
  });
  it('🔴 外から版が進んだ行だけ（自分の答えで既に知っている版・古い snapshot は数えない）', () => {
    expect([...advancedLinesOf(idx(1, { L1: 6, L2: 3 }), idx(1, { L1: 6, L2: 5, L3: 1 }))]).toEqual(['L2', 'L3']);
    expect([...advancedLinesOf(idx(1, { L1: 9 }), idx(1, { L1: 7 }))]).toEqual([]);
  });
  it('前の帳簿が無い・世代（epoch）が変わったなら全部の行', () => {
    expect([...advancedLinesOf(undefined, idx(1, { L1: 2 }))]).toEqual(['L1']);
    expect([...advancedLinesOf(idx(1, { L1: 9 }), idx(2, { L1: 1 }))]).toEqual(['L1']);
  });
  it('版・柵・世代のずれだけ読み直す（外場が入力中・租約切れ等は読み直しても変わらない）', () => {
    expect(['VERSION_CONFLICT', 'STALE_FENCE', 'STALE_EPOCH'].every(staleLineRejection)).toBe(true);
    expect(['LEASE_HELD', 'LEASE_EXPIRED', 'LEASE_REQUIRED', 'WORK_NOT_EDITABLE', null, undefined].some(staleLineRejection)).toBe(false);
  });
});

describe('overlayOwnCells（版ずれの後に送り直す値）', () => {
  const rec = (o: Partial<Record<string, string>>) => ({ itemId: '7', unitCode: 'kg', weight: '100', deductionWeight: '0', tareWeight: '0', dustRate: '0', ...o });
  const mine = { itemId: '7', weight: '120', deductionWeight: '0', tareWeight: '0', dustRate: '0' };
  it('🔴 PC が直した格（総重量）だけ重ね、外場が直した別の格（重量引）は外場の値のまま', () => {
    expect(overlayOwnCells(mine, rec({}), rec({ deductionWeight: '5' }))).toEqual({ ...mine, deductionWeight: '5' });
  });
  it('数の書き方違い（100.0）は直していない扱い・品目の選び直しは直した格', () => {
    expect(overlayOwnCells({ ...mine, weight: '100.0', itemId: '9' }, rec({}), rec({ weight: '130' }))).toEqual({ ...mine, itemId: '9', weight: '130' });
  });
  it('直す前の外場の値が無ければ PC の値を全部・外場の最新も無ければそのまま', () => {
    expect(overlayOwnCells(mine, undefined, rec({ deductionWeight: '5' }))).toEqual(mine);
    expect(overlayOwnCells(mine, rec({}), undefined)).toEqual(mine);
  });
});
