import { describe, expect, it } from 'vitest';
import { dialogBackdropCloses, dialogCloseAction, isPlainEscape, openingLastSet, openingNote, recordFormDirty, unsavedLineEdits } from './cashDailyDialogs';
import type { ReplenishRow } from '../types/cashDaily';

describe('現金日結 v4 PR2: ①② の入力の小窓（D 草稿 v5）', () => {
  describe('① の「どこから来た額か」', () => {
    const base = { countsTotal: 302200, legacy: null, carriedFrom: null, saving: false };
    it('面額なしの旧データが一番強い（磁貼の下の一行と同じ順）', () => {
      expect(openingNote({ ...base, legacy: 300000, carriedFrom: '2026-10-06', countsTotal: 0 })).toEqual({ kind: 'legacy' });
    });
    it('前の決算の残りを入れた日は「10-06 の結算の残り」（塊の注記と同じ MM-DD）', () => {
      expect(openingNote({ ...base, carriedFrom: '2026-10-06' })).toEqual({ kind: 'carried', date: '10-06' });
    });
    it('まだ空なら「まだ入れていない」。保存中は言わない', () => {
      expect(openingNote({ ...base, countsTotal: 0 })).toEqual({ kind: 'empty' });
      expect(openingNote({ ...base, countsTotal: 0, saving: true })).toBeNull();
    });
    it('人が入れた日は何も言わない（「最後に入れた」の欄が言う）', () => {
      expect(openingNote(base)).toBeNull();
    });
  });

  it('① を最後に入れた「時刻 人」: どちらかが無ければ言わない（推測しない）', () => {
    expect(openingLastSet('2026-10-20T08:12:30', ' 田中 ')).toEqual({ time: '08:12', by: '田中' });
    expect(openingLastSet('2026-10-20T08:12:30', null)).toBeNull();
    expect(openingLastSet(null, '田中')).toBeNull();
    expect(openingLastSet(undefined, '')).toBeNull();
  });

  it('🔴 ② で記録を書いている途中は、外（暗い所）を押しても閉じない —— 入れた枚数が黙って消える', () => {
    expect(dialogBackdropCloses(true)).toBe(false);
    expect(dialogBackdropCloses(false)).toBe(true);
  });

  it('🔴 入力法の変換中の Esc は閉じる合図ではない（isComposing・Safari 等の keyCode 229）', () => {
    expect(isPlainEscape({ key: 'Escape', isComposing: false, keyCode: 27 })).toBe(true);
    expect(isPlainEscape({ key: 'Escape', isComposing: true, keyCode: 27 })).toBe(false);
    expect(isPlainEscape({ key: 'Escape', isComposing: false, keyCode: 229 })).toBe(false);
    expect(isPlainEscape({ key: 'Enter', isComposing: false, keyCode: 13 })).toBe(false);
  });
  describe('🔴 ② の小窓: 記録していない入力があれば、× ・「完了」・Esc で黙って閉じない（#1020 PR2 査読）', () => {
    const zero = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    it('記録を追加: 枚数か理由が 1 つでも入っていれば「書きかけ」（いま見えていない側の列も数える）', () => {
      expect(recordFormDirty(zero, zero, '')).toBe(false);
      expect(recordFormDirty(zero, zero, '   ')).toBe(false);
      expect(recordFormDirty([0, 0, 0, 2, 0, 0, 0, 0, 0, 0], zero, '')).toBe(true);
      expect(recordFormDirty(zero, [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], '')).toBe(true);
      expect(recordFormDirty(zero, zero, '金庫へ戻す')).toBe(true);
    });
    const row = (lines: { line: number; count: number; deleted?: boolean }[]) => ({
      id: 7, time: '2026-10-20T09:00:00', operator: '田中', delta: {} as ReplenishRow['delta'], amount: 0,
      lines: lines.map(l => ({ denomination: 'yen1000', direction: 'IN', deleted: false, ...l })),
    }) as unknown as ReplenishRow;
    it('今日の記録: 直しかけの枚数が元と違う行が在れば「書きかけ」。元に戻した・消した行・無くなった行は数えない', () => {
      const rows = [row([{ line: 1, count: 3 }, { line: 2, count: 5, deleted: true }])];
      expect(unsavedLineEdits({}, rows)).toBe(false);
      expect(unsavedLineEdits({ '7:1': 3 }, rows)).toBe(false);
      expect(unsavedLineEdits({ '7:1': 4 }, rows)).toBe(true);
      expect(unsavedLineEdits({ '7:2': 9 }, rows)).toBe(false);
      expect(unsavedLineEdits({ '8:1': 9 }, rows)).toBe(false);
    });
    it('書きかけなら閉じずに「記録していない入力があります」を出す。無ければ閉じる', () => {
      expect(dialogCloseAction(true)).toBe('confirm');
      expect(dialogCloseAction(false)).toBe('close');
    });
  });
});
