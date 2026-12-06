import { describe, expect, it } from 'vitest';
import { counterNoIdNeeded, type CounterNoIdNeededInput } from './counterNoIdNeeded';

const base: CounterNoIdNeededInput = {
  mode: 'PURCHASE', quick: false, hasIdDoc: true, scannedHere: false, storedFrontIntakeId: 77, declaration: false,
};

describe('今回は証明書は不要です（大王 11-27）', () => {
  it('前回の写しを採用した老客で、この台に何も置いていない → reused', () => {
    expect(counterNoIdNeeded(base)).toBe('reused');
  });
  it('この台で証件を読んだ客には出さない（採用の後に置いた客も）', () => {
    expect(counterNoIdNeeded({ ...base, scannedHere: true })).toBeNull();
    expect(counterNoIdNeeded({ ...base, storedFrontIntakeId: null })).toBeNull();
  });
  it('申告の道は「不要」とは言わない → declaration', () => {
    expect(counterNoIdNeeded({ ...base, hasIdDoc: false, storedFrontIntakeId: null, declaration: true })).toBe('declaration');
  });
  it('新客（証件なし・申告でもない＝まだ読み取りの頁）・販売・法人の簡易受付は出さない', () => {
    expect(counterNoIdNeeded({ ...base, hasIdDoc: false, storedFrontIntakeId: null })).toBeNull();
    expect(counterNoIdNeeded({ ...base, mode: 'SALE' })).toBeNull();
    expect(counterNoIdNeeded({ ...base, quick: true })).toBeNull();
    expect(counterNoIdNeeded({ ...base, hasIdDoc: false, storedFrontIntakeId: null, declaration: true, quick: true })).toBeNull();
  });
});
