import { describe, expect, it } from 'vitest';
import { currentMonth, formatTargetInput, parseTargetInput, shiftMonth } from './monthlyPurchaseTarget';

describe('今月の仕入目標の入力', () => {
  it('空欄は未設定', () => {
    expect(parseTargetInput('')).toEqual({ kind: 'empty' });
    expect(parseTargetInput('  ')).toEqual({ kind: 'empty' });
  });
  it('全角・区切り・円記号を受ける', () => {
    expect(parseTargetInput('８０，０００，０００')).toEqual({ kind: 'amount', value: 80_000_000 });
    expect(parseTargetInput('¥80,000,000円')).toEqual({ kind: 'amount', value: 80_000_000 });
  });
  it('0・負・小数・文字・桁あふれは保存させない', () => {
    for (const s of ['0', '-5', '1.5', 'abc', '100000000000000']) {
      expect(parseTargetInput(s)).toEqual({ kind: 'invalid' });
    }
  });
  it('表示は 3 桁区切り・未設定は空', () => {
    expect(formatTargetInput(80000000)).toBe('80,000,000');
    expect(formatTargetInput(null)).toBe('');
  });
  it('当月は JST で決める（UTC 15:30 は翌日の JST）', () => {
    expect(currentMonth(new Date('2026-10-31T15:30:00Z'))).toBe('2026-11');
    expect(currentMonth(new Date('2026-10-31T14:30:00Z'))).toBe('2026-10');
  });
  it('月送りは年を跨ぐ', () => {
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2026-01', -1)).toBe('2025-12');
  });
});
