import { describe, expect, it } from 'vitest';
import { counterDoneView } from './counterDone';

describe('G4 counterDoneView', () => {
  it('買取は 伝票・代金 の 2 枚', () => {
    expect(counterDoneView({ sale: false, keyedPhone: false })).toEqual({ cards: ['slip', 'payment'], nextTimeHint: false });
  });
  it('今回 番号を打った客にだけ次回の一言', () => {
    expect(counterDoneView({ sale: false, keyedPhone: true }).nextTimeHint).toBe(true);
  });
  it('販売は伝票だけ・代金も次回の一言も出さない', () => {
    expect(counterDoneView({ sale: true, keyedPhone: true })).toEqual({ cards: ['slip'], nextTimeHint: false });
  });
});
