import { describe, expect, it } from 'vitest';
import { cashDifferenceWord } from './cashDifferenceWord';

describe('cashDifferenceWord — 差額を言葉にする（大王 09-27）', () => {
  it('+5: 現金が多い（お客様へのお支払いが少なかったかもしれない）', () => {
    expect(cashDifferenceWord(5)).toEqual({ tone: 'over', key: 'dailySettlement.verify.explain.over', amount: 5, mark: '▲' });
  });
  it('−5: 現金が少ない（多く払ったかもしれない）・金額は絶対値', () => {
    expect(cashDifferenceWord(-5)).toEqual({ tone: 'short', key: 'dailySettlement.verify.explain.short', amount: 5, mark: '▼' });
  });
  it('0: ぴったり', () => {
    expect(cashDifferenceWord(0)).toEqual({ tone: 'match', key: 'dailySettlement.verify.explain.match', amount: 0, mark: '✓' });
  });
});
