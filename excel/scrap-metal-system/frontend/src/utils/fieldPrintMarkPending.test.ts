// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { dropFieldPrintMark, keepFieldPrintMarks, pendingFieldPrintMarks } from './fieldPrintMarkPending';
import type { FieldWorkRef, SlipStatus } from '../types';

const tab = (workId: string, over: { slipStatus?: SlipStatus; savedSlipId?: number | null; fieldWork?: Partial<FieldWorkRef> } = {}) => ({
  slipStatus: 'PRINTED' as SlipStatus, savedSlipId: 42, ...over,
  fieldWork: { workId, shiftId: 's1', ...(over.fieldWork ?? {}) },
});

beforeEach(() => sessionStorage.clear());

describe('印刷済みを伝える前に閉じたタブ（#949 査読）', () => {
  it('🔴 伝える必要のあるタブだけ残す（未印刷・伝達済み・諦めた・外場で削除は残さない）', () => {
    keepFieldPrintMarks([
      tab('w1'),
      tab('w2', { slipStatus: 'SAVED' }),
      tab('w3', { fieldWork: { printedAt: 1 } }),
      tab('w4', { fieldWork: { printMarkGiveUp: true } }),
      tab('w5', { fieldWork: { discardedAt: 1 } }),
      { slipStatus: 'PRINTED' as SlipStatus, savedSlipId: 9 },
    ], 7, 1000);
    expect(pendingFieldPrintMarks('s1', 7, 1000)).toEqual([{ workId: 'w1', shiftId: 's1', slipId: 42, actor: 7, at: 1000 }]);
  });

  it('班次・操作員で絞る・同じ来場は 1 つ・消せる・1 日を過ぎたら捨てる', () => {
    keepFieldPrintMarks([tab('w1')], 7, 1000);
    keepFieldPrintMarks([tab('w1', { savedSlipId: 43 })], 7, 2000);
    expect(pendingFieldPrintMarks('s1', 7, 2000)).toEqual([{ workId: 'w1', shiftId: 's1', slipId: 43, actor: 7, at: 2000 }]);
    expect(pendingFieldPrintMarks('s2', 7, 2000)).toEqual([]);
    expect(pendingFieldPrintMarks('s1', 8, 2000)).toEqual([]);
    expect(pendingFieldPrintMarks('s1', 7, 2000 + 24 * 3600_000)).toEqual([]);
    expect(sessionStorage.getItem('field-print-mark-pending/1')).toBeNull();
    keepFieldPrintMarks([tab('w2')], 7, 3000);
    dropFieldPrintMark('w2');
    expect(pendingFieldPrintMarks('s1', 7, 3000)).toEqual([]);
  });

  it('壊れた中身は読み飛ばす（閉じる・開単を止めない）', () => {
    sessionStorage.setItem('field-print-mark-pending/1', '{not json');
    expect(pendingFieldPrintMarks('s1', 7)).toEqual([]);
    sessionStorage.setItem('field-print-mark-pending/1', JSON.stringify([{ workId: 1 }, null]));
    expect(pendingFieldPrintMarks('s1', 7)).toEqual([]);
  });
});
