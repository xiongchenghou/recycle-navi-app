// 「外場へ回す」（PC の伝票を外場の来場として作る・D 草稿 7ZMZzo7fqxi1DYqiDz9zd4）の判断。
// 釦の顔は fieldHandoverFaceOf、PC 発の来場（origin PC）を外場で削除されたときの例外は fieldLaunch.ts の各判断。
import { describe, expect, it } from 'vitest';
import { emptySlipFormItem, type FieldWorkRef, type SlipFormItem } from '../types';
import {
  decodeFieldHandoverResult, FIELD_HANDOVER_MAX_LINES, fieldHandoverFaceOf, fieldHandoverRequestOf, isPcOriginField,
  itemsAfterHandover, seenReadingsAfterHandover,
} from './fieldHandover';
import { canReturnToField, fieldTopLineShown, fieldWorkPatchOf, fieldWorkSyncPatchOf, isFieldDeleted, isFieldReturned, tracksReturnChanges } from './fieldLaunch';
import { isReturnedFieldTab } from './fieldParked';
import type { FieldLaunchExtra } from '../field/realFieldLaunch';

const target = { shiftId: 's1', deviceKey: 'k1' };
const tab = (p: Partial<{ slipType: 'PURCHASE' | 'SALE'; slipStatus: 'PRINTED' | 'SAVED'; plateNo: string; fieldWork: FieldWorkRef }> = {}) => ({
  slipType: 'PURCHASE' as const, plateNo: '4260', ...p,
});
const pcWork = (p: Partial<FieldWorkRef> = {}): FieldWorkRef => ({ workId: 'w1', shiftId: 's1', callNumber: 3, origin: 'PC', handedOverAt: 1_000, ...p });

describe('fieldHandoverFaceOf（釦の顔）', () => {
  it('仕入・未印刷・車番あり・外場が開いている → ready', () => {
    expect(fieldHandoverFaceOf(tab(), target)).toEqual({ kind: 'ready' });
  });
  it('販売・印刷済みは枠だけ（none）', () => {
    expect(fieldHandoverFaceOf(tab({ slipType: 'SALE' }), target).kind).toBe('none');
    expect(fieldHandoverFaceOf(tab({ slipStatus: 'PRINTED' }), target).kind).toBe('none');
  });
  it('外場から来たタブは none（外場へ戻すの側）', () => {
    expect(fieldHandoverFaceOf(tab({ fieldWork: { workId: 'w9', shiftId: 's1' } }), target).kind).toBe('none');
  });
  it('回した後は shared（時刻つき）、外場で外されたら ready へ戻る', () => {
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork() }), target)).toEqual({ kind: 'shared', at: 1_000 });
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ discardedAt: 2_000 }) }), target)).toEqual({ kind: 'ready' });
  });
  it('車番が空 → noPlate、外場が開いていない → closed（車番が先）', () => {
    expect(fieldHandoverFaceOf(tab({ plateNo: ' ' }), target).kind).toBe('noPlate');
    expect(fieldHandoverFaceOf(tab(), null).kind).toBe('closed');
    expect(fieldHandoverFaceOf(tab({ plateNo: '' }), null).kind).toBe('noPlate');
  });
});

describe('PC 発の来場を外場で外した後（赤くしない・印刷できる）', () => {
  const gone = { slipStatus: 'SAVED' as const, fieldWork: pcWork({ discardedAt: 2_000, discardedBy: 'DT3-1' }) };
  it('isPcOriginField', () => {
    expect(isPcOriginField(gone)).toBe(true);
    expect(isPcOriginField({ fieldWork: { workId: 'w', shiftId: 's' } })).toBe(false);
  });
  it('isFieldDeleted は false（印刷を止めない）。外場発は従来どおり true', () => {
    expect(isFieldDeleted(gone)).toBe(false);
    expect(isFieldDeleted({ fieldWork: { workId: 'w', shiftId: 's', discardedAt: 1 } })).toBe(true);
  });
  it('外場が変えた黄色は外された後も印刷まで残す', () => {
    expect(tracksReturnChanges(gone)).toBe(true);
    expect(tracksReturnChanges({ ...gone, slipStatus: 'PRINTED' })).toBe(false);
    expect(tracksReturnChanges({ fieldWork: pcWork() })).toBe(true);
  });
  it('外場の帯（最上段の線）と「外場へ戻す」は出さない', () => {
    expect(fieldTopLineShown({ fieldWork: pcWork() })).toBe(false);
    expect(canReturnToField({ fieldWork: pcWork() })).toBe(false);
  });
});

describe('外場端末がつながっていない（大王 10-30）', () => {
  it('ready / again の代わりに noTerminal。車番なし・外場が閉じているほうが先', () => {
    expect(fieldHandoverFaceOf(tab(), target, false)).toEqual({ kind: 'noTerminal' });
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: true }) }), target, false)).toEqual({ kind: 'noTerminal' });
    expect(fieldHandoverFaceOf(tab({ plateNo: '' }), target, false).kind).toBe('noPlate');
    expect(fieldHandoverFaceOf(tab(), null, false).kind).toBe('closed');
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: true }) }), null, false).kind).toBe('closed');
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: false }) }), target, false)).toEqual({ kind: 'shared', at: 1_000 });
    expect(fieldHandoverFaceOf(tab(), target, true)).toEqual({ kind: 'ready' });
  });
});

describe('外場が送信して戻った PC 発の来場をもう一度回す（大王 10-27 問答卡・裁定 147）', () => {
  it('外場が送信した（戻していない）→ again。外場が開いていなければ closed', () => {
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: true }) }), target)).toEqual({ kind: 'again' });
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: true }) }), null).kind).toBe('closed');
  });
  it('まだ量っている間は shared のまま。もう一度回した後は shared（回した時刻）', () => {
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: false }) }), target)).toEqual({ kind: 'shared', at: 1_000 });
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: false, returnedAt: 5_000 }) }), target)).toEqual({ kind: 'shared', at: 5_000 });
    // 戻した直後で同期前（fieldSent がまだ true）でも、もう一度は出さない（二重に回さない）
    expect(fieldHandoverFaceOf(tab({ fieldWork: pcWork({ fieldSent: true, returnedAt: 5_000 }) }), target)).toEqual({ kind: 'shared', at: 5_000 });
  });
  it('印刷済み・販売は出さない（none）', () => {
    expect(fieldHandoverFaceOf(tab({ slipStatus: 'PRINTED', fieldWork: pcWork({ fieldSent: true }) }), target).kind).toBe('none');
  });
  it('PC 発は戻しても PC を止めない（保存・印刷・書き戻し）・閉じるときに戻しの二問を出さない。外場発は従来どおり', () => {
    const back = { fieldWork: pcWork({ returnedAt: 5_000 }) };
    expect(isFieldReturned(back)).toBe(false);
    expect(isReturnedFieldTab(back)).toBe(false);
    const fieldBack = { fieldWork: { workId: 'w', shiftId: 's', returnedAt: 5_000 } };
    expect(isFieldReturned(fieldBack)).toBe(true);
    expect(isReturnedFieldTab(fieldBack)).toBe(true);
  });
  const extra = (p: Partial<FieldLaunchExtra>): FieldLaunchExtra => ({
    workId: 'w1', lifecycle: 'open', atCursor: { epoch: 1, seq: 1 }, fieldStatus: 'weighing', remark: null, returned: null, lastReturn: null, printed: null, ...p,
  } as FieldLaunchExtra);
  it('送信したかは後端の fieldStatus（complete）で知る', () => {
    expect(fieldWorkPatchOf(extra({ fieldStatus: 'complete' })).fieldSent).toBe(true);
    expect(fieldWorkPatchOf(extra({ fieldStatus: 'weighing' })).fieldSent).toBe(false);
  });
  it('もう一度回しても前の周の黄色を捨てない（PC 発）。外場発の新しい戻しは従来どおり捨てる', () => {
    const marks = { 'field:r1': { row: 'added' as const } };
    const returned = extra({ returned: { returnId: 'x', returnedAtMs: 9_000, fieldTouched: false } } as Partial<FieldLaunchExtra>);
    expect(fieldWorkSyncPatchOf(pcWork({ returnMarks: marks }), returned).returnMarks).toBeUndefined();
    expect('returnMarks' in fieldWorkSyncPatchOf(pcWork({ returnMarks: marks }), returned)).toBe(false);
    expect('returnMarks' in fieldWorkSyncPatchOf({ workId: 'w', shiftId: 's', returnMarks: marks }, returned)).toBe(true);
  });
});

describe('送る中身と答えの当て方', () => {
  const row = (p: Partial<SlipFormItem>): SlipFormItem => ({ ...emptySlipFormItem(), ...p });
  const items = [
    row({ productId: 11, productName: '鉄くず H2', grossWeight: '2480.0', emptyWeight: '1620', unitPrice: '987' }),
    row({ productName: '手打ち品', grossWeight: '30' }),
    row({ productId: 12, productName: '雑線', grossWeight: '135.50', dustRate: '' }),
    row({}),
  ];
  const tab = { plateNo: ' 4260 ', pendingPlateRegion: '横浜', pendingPlateClass: '401', pendingPlateKana: 'わ', items };

  it('商品の付いた行だけ・重量は十進の形（空は 0）・単価は送らない', () => {
    const req = fieldHandoverRequestOf(tab);
    expect(req.plate).toEqual({ number: '4260', region: '横浜', class: '401', kana: 'わ' });
    expect(req.rowIndexes).toEqual([0, 2]);
    expect(req.lines).toEqual([
      { itemId: '11', weight: '2480', tareWeight: '1620', dustRate: '0', deductionWeight: '0' },
      { itemId: '12', weight: '135.5', tareWeight: '0', dustRate: '0', deductionWeight: '0' },
    ]);
    expect(JSON.stringify(req)).not.toContain('987');
  });

  it('🔴 外場の「その他」（品名未入力・productId ""）の行は送らない（後端が来場ごと 400 で断り、回せなくなる）', () => {
    const other = row({ productId: '' as unknown as number, productName: '', grossWeight: '80' });
    const req = fieldHandoverRequestOf({ plateNo: '1', items: [items[0], other] });
    expect(req.rowIndexes).toEqual([0]);
    expect(req.lines.map((l) => l.itemId)).toEqual(['11']);
  });

  it('8 行目以降は送らない（伝票 1 枚 7 行）', () => {
    const many = Array.from({ length: 9 }, (_, i) => row({ productId: i + 1, productName: 'x', grossWeight: '1' }));
    expect(fieldHandoverRequestOf({ plateNo: '1', items: many }).lines).toHaveLength(FIELD_HANDOVER_MAX_LINES);
  });

  it('答えの鍵を送った行へ付け、既読は送った値そのもの（最初の読取で黄色にならない）', () => {
    const req = fieldHandoverRequestOf(tab);
    const reply = decodeFieldHandoverResult({
      workId: 'w1', shiftId: 's1', callNumber: 4, handedOverAtMs: 5,
      readings: [{ index: 0, lineId: 'pc-a', readingId: 'pc-a' }, { index: 1, lineId: 'pc-b', readingId: 'pc-b' }],
    });
    const next = itemsAfterHandover(items, req, reply);
    expect(next.map((i) => i.clientItemKey ?? null)).toEqual(['field:pc-a', null, 'field:pc-b', null]);
    expect(next[0]).toMatchObject({ grossWeight: '2480', emptyWeight: '1620', dustRate: '0', weightDeduction: '0', unitPrice: '987' });
    expect(next[1]).toBe(items[1]);
    expect(seenReadingsAfterHandover(next)).toEqual({
      'pc-a': { productId: '11', productName: '鉄くず H2', gross: '2480', deduction: '0', tare: '1620', dustRate: '0' },
      'pc-b': { productId: '12', productName: '雑線', gross: '135.5', deduction: '0', tare: '0', dustRate: '0' },
    });
  });

  it('返事を待つ間に行が入れ替わったら鍵を付けない', () => {
    const req = fieldHandoverRequestOf(tab);
    const reply = decodeFieldHandoverResult({ workId: 'w1', shiftId: 's1', callNumber: 4, handedOverAtMs: 5, readings: [{ index: 1, lineId: 'b', readingId: 'b' }] });
    const swapped = [items[0], items[1], row({ productId: 99, productName: '別', grossWeight: '1' })];
    expect(itemsAfterHandover(swapped, req, reply)[2].clientItemKey).toBeUndefined();
  });

  it('形の違う答えは読まない', () => {
    expect(() => decodeFieldHandoverResult({ workId: 'w', shiftId: 's', callNumber: 1, handedOverAtMs: 1, readings: [{ index: 0 }] })).toThrow();
    expect(() => decodeFieldHandoverResult({ workId: '', shiftId: 's', callNumber: 1, handedOverAtMs: 1, readings: [] })).toThrow();
  });
});
