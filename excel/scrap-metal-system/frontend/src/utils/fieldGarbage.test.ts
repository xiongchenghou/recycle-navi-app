import { describe, expect, it } from 'vitest';
import { isFieldGarbage, isFieldGarbageLine, mergeFieldGarbage } from './fieldGarbage';
import { offSlipChargesForRequest } from './offSlipCharges';
import type { OffSlipChargeLine, OffSlipChargeType } from '../types';
import type { FieldReadingPatch } from './fieldOrderTabs';

const gomiType: OffSlipChargeType = { id: 9, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', defaultPrice: 150, showOnEntry: true, sortOrder: 0 };
const g = (readingId: string, gross: string, tare = '0', prev?: { gross: string; tare?: string }): FieldReadingPatch => ({
  readingId, productId: 'gomi', productName: '', gross, deduction: '0', tare, dustRate: '0',
  ...(prev ? { prev: { productId: 'gomi', productName: '', gross: prev.gross, deduction: '0', tare: prev.tare ?? '0', dustRate: '0' } } : {}),
});

/** 外場のゴミ → PC のゴミ行（契約 field-gomi-contract §3） */
describe('mergeFieldGarbage', () => {
  it('新しい読取は PC のゴミの単価で行を足す（総重量・皮重・正味・field: の鍵）', () => {
    const r = mergeFieldGarbage([], [g('r1', '130.5', '10')], gomiType, 'PURCHASE');
    expect(r).toMatchObject({ changed: true, conflicts: 0 });
    expect(r.lines).toEqual([{
      chargeTypeId: 9, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', unitPrice: 150, defaultPrice: 150,
      clientKey: 'field:r1', grossWeight: 130.5, tareWeight: 10, quantity: 120.5,
    }]);
    expect(isFieldGarbageLine(r.lines[0])).toBe(true);
  });

  it('皮重が無ければ総重量がそのまま正味・小数 2 桁は 0.1 へ切り捨て', () => {
    const r = mergeFieldGarbage(undefined, [{ ...g('r1', '40.09'), tare: undefined }], gomiType, 'PURCHASE');
    expect(r.lines[0]).toMatchObject({ grossWeight: 40, tareWeight: 0, quantity: 40 });
  });

  it('販売の伝票には足さない', () => {
    expect(mergeFieldGarbage([], [g('r1', '50')], gomiType, 'SALE')).toEqual({ lines: [], changed: false, conflicts: 0 });
  });

  it('PC の手打ちのゴミ行には触らず、外場の行を別に足す', () => {
    const manual: OffSlipChargeLine = { chargeTypeId: 9, name: 'ゴミ', unitKind: 'KG', unitLabel: 'kg', quantity: 5, unitPrice: 150, defaultPrice: 150 };
    const r = mergeFieldGarbage([manual], [g('r1', '50')], gomiType, 'PURCHASE');
    expect(r.lines[0]).toBe(manual);
    expect(r.lines).toHaveLength(2);
    expect(isFieldGarbageLine(manual)).toBe(false);
  });

  it('外場が直した値は、操作員が手を入れていない欄だけ映す（手を入れた欄は数える）', () => {
    const first = mergeFieldGarbage([], [g('r1', '50', '5')], gomiType, 'PURCHASE').lines;
    const moved = mergeFieldGarbage(first, [g('r1', '60', '6', { gross: '50', tare: '5' })], gomiType, 'PURCHASE');
    expect(moved).toMatchObject({ changed: true, conflicts: 0 });
    expect(moved.lines[0]).toMatchObject({ grossWeight: 60, tareWeight: 6, quantity: 54, unitPrice: 150 });

    const touched = [{ ...first[0], grossWeight: 55, quantity: 50 }];
    const r = mergeFieldGarbage(touched, [g('r1', '60', '6', { gross: '50', tare: '5' })], gomiType, 'PURCHASE');
    expect(r.conflicts).toBe(1);
    expect(r.lines[0]).toMatchObject({ grossWeight: 55, tareWeight: 6, quantity: 49 });
  });

  it('操作員が消した行は戻さない', () => {
    expect(mergeFieldGarbage([], [g('r1', '60', '6', { gross: '50', tare: '5' })], gomiType, 'PURCHASE'))
      .toEqual({ lines: [], changed: false, conflicts: 0 });
  });

  it('同じ値なら changed にしない', () => {
    const first = mergeFieldGarbage([], [g('r1', '50', '5')], gomiType, 'PURCHASE').lines;
    expect(mergeFieldGarbage(first, [g('r1', '50', '5', { gross: '50', tare: '5' })], gomiType, 'PURCHASE').changed).toBe(false);
  });

  it('品目の読取はゴミと見ない・送るときは画面だけの鍵を外す', () => {
    expect(isFieldGarbage({ productId: '7' })).toBe(false);
    expect(isFieldGarbage({ productId: '' })).toBe(false);
    expect(isFieldGarbage({ productId: 'gomi' })).toBe(true);
    const lines = mergeFieldGarbage([], [g('r1', '50', '5')], gomiType, 'PURCHASE').lines;
    expect(offSlipChargesForRequest(lines, 'PURCHASE')?.[0]).not.toHaveProperty('clientKey');
  });
});
