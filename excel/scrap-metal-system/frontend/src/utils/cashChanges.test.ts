import { describe, expect, it } from 'vitest';
import type { DayChangeItem } from '../types/cashDaily';
import { dayChangeCounts, filterDayChanges, isCloseBoundary, moveDirection, showExpectedDelta } from './cashChanges';

const item = (over: Partial<DayChangeItem>): DayChangeItem => ({
  at: '2026-10-18T10:00:00', by: '山田', area: 'REPLENISH', kind: 'REPLENISH_ADD', removal: false, before: null, after: null,
  amount: 1000, difference: null, expectedDelta: 1000, slipNo: null, label: null, reason: null, afterClose: false, ...over,
});

describe('今日の変更の絞り込み・件数', () => {
  const items = [
    item({}),
    item({ kind: 'LEDGER_CANCEL', area: 'LEDGER', reason: '二重に記入' }),
    item({ kind: 'SETTLE', area: 'SETTLE', expectedDelta: null }),
    item({ kind: 'EXPENSE_DELETE', area: 'EXPENSE', reason: '  ', afterClose: true, expectedDelta: null }),
    item({ kind: 'REPLENISH_EDIT', reason: '数え直し', afterClose: true }),
  ];
  it('すべて／理由あり（空白だけの理由は無し扱い）／決算後だけ', () => {
    expect(filterDayChanges(items, 'all')).toHaveLength(5);
    expect(filterDayChanges(items, 'reason').map(i => i.kind)).toEqual(['LEDGER_CANCEL', 'REPLENISH_EDIT']);
    expect(filterDayChanges(items, 'afterClose').map(i => i.kind)).toEqual(['EXPENSE_DELETE', 'REPLENISH_EDIT']);
  });
  it('件数は全件と決算後', () => {
    expect(dayChangeCounts(items)).toEqual({ total: 5, afterClose: 2 });
    expect(dayChangeCounts([])).toEqual({ total: 0, afterClose: 0 });
  });
  it('境目の線は「すべて」のときの最初の精算の後だけ', () => {
    expect(isCloseBoundary(items[2], 'all')).toBe(true);
    expect(isCloseBoundary(items[2], 'reason')).toBe(false);
    expect(isCloseBoundary(item({ kind: 'RESETTLE', area: 'SETTLE' }), 'all')).toBe(false);
  });
});

describe('あるべき残高の行', () => {
  it('null と 0 は出さない・正負は出す', () => {
    expect(showExpectedDelta(item({ expectedDelta: null }))).toBe(false);
    expect(showExpectedDelta(item({ expectedDelta: 0 }))).toBe(false);
    expect(showExpectedDelta(item({ expectedDelta: -2000 }))).toBe(true);
  });
});

describe('別の日へ移した行の向き（第 7 批）', () => {
  const base = { at: null, by: null, removal: false, before: null, after: null, amount: 100, difference: null, expectedDelta: null, slipNo: null, label: null, reason: null, afterClose: false };
  it('元の日は「へ移動」・先の日は「から移動」。相手の日が無い・ほかの種類は null', () => {
    expect(moveDirection({ ...base, area: 'LEDGER', kind: 'LEDGER_MOVE_OUT', otherDate: '2026-10-17' })).toEqual({ dir: 'to', date: '2026-10-17' });
    expect(moveDirection({ ...base, area: 'EXPENSE', kind: 'EXPENSE_MOVE_IN', otherDate: '2026-10-18' })).toEqual({ dir: 'from', date: '2026-10-18' });
    expect(moveDirection({ ...base, area: 'LEDGER', kind: 'LEDGER_MOVE_OUT', otherDate: null })).toBeNull();
    expect(moveDirection({ ...base, area: 'LEDGER', kind: 'LEDGER_CANCEL', otherDate: '2026-10-17' })).toBeNull();
  });
});
