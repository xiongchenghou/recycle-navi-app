import { describe, expect, it } from 'vitest';
import type { PettyCashEntry } from '../api/cashManagement';
import { pettyEntryKey, selectableKeys, summarizeSelection } from './pettyCashSelection';

const e = (kind: 'REFILL' | 'EXPENSE', sourceId: number, amount: number): PettyCashEntry =>
  ({ kind, sourceId, amount, date: '2026-10-01', accountId: null, accountName: null, description: null,
    balance: 0, categoryId: null, categoryName: null } as PettyCashEntry);

describe('pettyCashSelection', () => {
  const entries = [e('REFILL', 1, 50000), e('EXPENSE', 1, 1200), e('EXPENSE', 2, 800)];

  it('キーは kind を含む（同じ sourceId の補充と支出を取り違えない）', () => {
    expect(pettyEntryKey(entries[0])).not.toBe(pettyEntryKey(entries[1]));
  });
  it('選べるのは支出だけ', () => {
    expect(selectableKeys(entries)).toEqual(['EXPENSE-1', 'EXPENSE-2']);
  });
  it('補充キーが選択集合に紛れても合計に入れない', () => {
    expect(summarizeSelection(entries, new Set(['REFILL-1', 'EXPENSE-2']))).toEqual({ count: 1, total: 800 });
  });
  it('現在の行に無いキー（削除済み・別の月）は数えない', () => {
    expect(summarizeSelection(entries, new Set(['EXPENSE-99', 'EXPENSE-1']))).toEqual({ count: 1, total: 1200 });
  });
  it('金額は現在値（訂正後）を読む', () => {
    const corrected = [e('EXPENSE', 1, 1500)];
    expect(summarizeSelection(corrected, new Set(['EXPENSE-1']))).toEqual({ count: 1, total: 1500 });
  });
  it('空選択は 0 件 0 円', () => {
    expect(summarizeSelection(entries, new Set())).toEqual({ count: 0, total: 0 });
  });
});
