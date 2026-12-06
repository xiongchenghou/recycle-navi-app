import { describe, expect, it } from 'vitest';
import { flipSign, parseYenInteger, validateExpenseOpening, withPreviousAmounts, yenText } from './expenseOpening';
import type { ExpenseOpeningRow } from '../types';

const row = (id: number, asOfDate: string, amount: number): ExpenseOpeningRow =>
  ({ id, asOfDate, amount, note: null, setBy: '山田', setAt: `2026-10-10T15:${String(id).padStart(2, '0')}:00` });

describe('経費繰越の起点: 入力検証（後端と同じ規則）', () => {
  const today = '2026-10-10';
  it('日付は必須・今日以前、金額は整数円（マイナス可・全角可・カンマ可）', () => {
    expect(validateExpenseOpening({ asOfDate: '2026-09-01', amountText: '−8,290' }, today)).toEqual({ amount: -8290 });
    expect(validateExpenseOpening({ asOfDate: '2026-10-10', amountText: '０' }, today)).toEqual({ amount: 0 });
    expect(validateExpenseOpening({ asOfDate: '2026-10-11', amountText: '1' }, today)).toEqual({ dateError: 'dateFuture' });
    expect(validateExpenseOpening({ asOfDate: '', amountText: '1' }, today)).toEqual({ dateError: 'dateRequired' });
    expect(validateExpenseOpening({ asOfDate: '2026-09-01', amountText: '' }, today)).toEqual({ amountError: 'amountRequired' });
    expect(validateExpenseOpening({ asOfDate: '2026-09-01', amountText: '−8,920.5' }, today)).toEqual({ amountError: 'amountNotInteger' });
    expect(validateExpenseOpening({ asOfDate: '2026-09-01', amountText: '12a' }, today)).toEqual({ amountError: 'amountNotInteger' });
    expect(validateExpenseOpening({ asOfDate: '2026-09-01', amountText: '100000000000000' }, today)).toEqual({ amountError: 'amountTooLarge' });
  });
  it('両方まちがっていれば両方返し、金額は出さない', () => {
    expect(validateExpenseOpening({ asOfDate: '2026-12-01', amountText: 'x' }, today)).toEqual({ dateError: 'dateFuture', amountError: 'amountNotInteger' });
  });
  it('parseYenInteger / flipSign', () => {
    expect(parseYenInteger(' -1,234 ')).toBe(-1234);
    expect(parseYenInteger('－５')).toBe(-5);
    expect(flipSign('8290')).toBe('-8290');
    expect(flipSign('−8,290')).toBe('8290');
    expect(flipSign('')).toBe('');
    expect(flipSign('abc')).toBe('abc');
    expect(flipSign('0')).toBe('0');
  });
  it('yenText は負数を − で出す', () => {
    expect(yenText(-8290)).toBe('−8,290');
    expect(yenText(300000)).toBe('300,000');
  });
});

describe('変更履歴の「旧→新」', () => {
  it('同じ起点日付のひとつ前の設定が旧値。日付が違えば旧値なし', () => {
    const rows = [row(3, '2026-09-01', -8920), row(2, '2026-08-01', 100), row(1, '2026-09-01', -8290)];
    const out = withPreviousAmounts(rows);
    expect(out.map((e) => e.previousAmount)).toEqual([-8290, null, null]);
  });
  it('空でも落ちない', () => {
    expect(withPreviousAmounts([])).toEqual([]);
  });
});
