import { describe, expect, it } from 'vitest';
import type { CashDeposit } from '../types';
import { DENOMINATIONS } from './denominations';
import {
  describeRefill, emptyRefillInput, refillLog, refillParts, refillSheetsOf, refillTotal, shiftDay, stepRefill, summarizeRefills, toSheetInput,
} from './cashRefill';

const d10000 = DENOMINATIONS.find((d) => d.key === 'yen10000')!;
const d100 = DENOMINATIONS.find((d) => d.key === 'yen100')!;

const dep = (patch: Partial<CashDeposit>): CashDeposit => ({
  id: 1, depositDate: '2026-10-06', depositTime: '2026-10-06T10:00:00', amount: 0,
  depositType: 'ADDITIONAL', operatorName: 'A', notes: '', ...patch,
});

describe('現金補充クイック入力：束／本＋枚 → 枚数（大王 2026-10-06）', () => {
  it('1万円札 2 束＋35 枚 = 235 枚、100円玉 1 本＋7 枚 = 57 枚。送る形は既存の SheetInput', () => {
    const input = emptyRefillInput();
    input.yen10000 = { bundles: '2', loose: '35' };
    input.yen100 = { bundles: '1', loose: '7' };
    expect(refillSheetsOf(d10000, input)).toBe(235);
    expect(refillSheetsOf(d100, input)).toBe(57);
    const sheets = toSheetInput(input);
    expect(sheets.yen10000).toBe('235');
    expect(sheets.yen100).toBe('57');
    expect(sheets.yen5000).toBe('');
    expect(refillTotal(input)).toBe(235 * 10000 + 57 * 100);
  });

  it('空欄・負数・ゴミは 0。± は 0 未満を作らず、0 は空文字へ戻す', () => {
    const input = emptyRefillInput();
    input.yen10000 = { bundles: '-3', loose: 'abc' };
    expect(refillSheetsOf(d10000, input)).toBe(0);
    expect(refillTotal(input)).toBe(0);
    expect(stepRefill('', -1)).toBe('');
    expect(stepRefill('1', -1)).toBe('');
    expect(stepRefill('1', 1)).toBe('2');
    expect(stepRefill(undefined, 1)).toBe('1');
  });

  it('本日の累計は ADDITIONAL だけ数える（OPENING は開始残高、EXPENSE_FUND は小口の財布）', () => {
    const summary = summarizeRefills([
      dep({ id: 1, amount: 1000000, yen10000: 100, depositTime: '2026-10-06T09:00:00' }),
      dep({ id: 2, amount: 50000, depositType: 'OPENING', yen10000: 5 }),
      dep({ id: 3, amount: 30000, depositType: 'EXPENSE_FUND', yen10000: 3 }),
      dep({ id: 4, amount: 700, yen100: 7, depositTime: '2026-10-06T14:00:00' }),
    ]);
    expect(summary.total).toBe(1000700);
    expect(summary.count).toBe(2);
    expect(summary.sheets.yen10000).toBe(100);
    expect(summary.sheets.yen100).toBe(7);
    expect(summary.sheets.yen5000).toBe(0);
    // 新しい順（取り消しは直近から）
    expect(summary.rows.map((r) => r.id)).toEqual([4, 1]);
  });

  it('金種のない旧データ（yen_* が null）は金額だけ累計へ入る', () => {
    const summary = summarizeRefills([dep({ id: 9, amount: 12345, yen10000: null })]);
    expect(summary.total).toBe(12345);
    expect(summary.sheets.yen10000).toBe(0);
  });

  it('累計の言い方: 0 は「0枚」、束と端数、硬貨は「本」', () => {
    expect(describeRefill(d10000, 0)).toBe('0枚');
    expect(describeRefill(d10000, 235)).toBe('2束35枚');
    expect(describeRefill(d10000, 100)).toBe('1束');
    expect(describeRefill(d100, 50)).toBe('1本');
    expect(describeRefill(d100, 7)).toBe('7枚');
  });
});

describe('補充 1 件ごとの金種（大王 2026-10-12「每一笔放了哪些面额、几张要能追溯」）', () => {
  it('動いた金種だけを高い順に。束・本ちょうどなら括弧で添える。減らした行は −', () => {
    expect(refillParts({ yen10000: 100, yen1000: 0, yen500: 1, yen100: 50 }).map(p => p.label))
      .toEqual(['1万円札 +100枚（1束）', '500円玉 +1枚', '100円玉 +50枚（1本）']);
    expect(refillParts({ yen1000: -5 }).map(p => p.label)).toEqual(['千円札 −5枚']);
    expect(refillParts({ yen10000: null, yen5: undefined })).toEqual([]);
  });

  it('今ある補充と取り消した補充を時刻の新しい順に混ぜ、取り消した行には誰・何時を付ける', () => {
    const rows = [{ id: 1, depositTime: '2026-10-12T13:46:00', amount: 500, operatorName: '甲', depositType: 'ADDITIONAL', yen100: 5 }] as never[];
    const deleted = [{ id: 2, amount: 100, time: '2026-10-12T12:05:00', operator: '甲', cancelledBy: '乙',
      cancelledAt: '2026-10-12T12:10:30', delta: { yen100: 1 } }];
    const log = refillLog(rows, deleted);
    expect(log.map(i => i.id)).toEqual([1, 2]);
    expect(log[0].cancelled).toBeNull();
    expect(log[0].parts.map(p => p.label)).toEqual(['100円玉 +5枚']);
    expect(log[1].cancelled).toEqual({ by: '乙', at: '12:10' });
    expect(log[1].parts.map(p => p.label)).toEqual(['100円玉 +1枚']);
  });

  it('面額を書く前の旧い取消（delta が null）は金額だけ出し、面額を推測しない', () => {
    const log = refillLog([], [{ id: 3, amount: 500, time: '2026-10-11T09:00:00', operator: '甲', cancelledBy: '乙', cancelledAt: '2026-10-11T09:01:00', delta: null }]);
    expect(log[0].amount).toBe(500);
    expect(log[0].parts).toEqual([]);
  });

  it('🔴 v3 訂正で減った枚数（負）も累計に入れる（現金日結の ② と同じ数になる）', () => {
    const summary = summarizeRefills([dep({ id: 1, amount: 20000, yen10000: 2 }), dep({ id: 2, amount: -10000, yen10000: -1 })]);
    expect(summary.sheets.yen10000).toBe(1);
    expect(summary.total).toBe(10000);
  });

  it('日付を 1 日ずつ動かす（月・年の境目も）', () => {
    expect(shiftDay('2026-10-01', -1)).toBe('2026-09-30');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });
});
