import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import { counterAfterSplitReturn } from './counterTabReset';
import { splitReturnImpact } from './slipSplitReturn';

const s = (o: Partial<CounterSession>) => ({ id: 'a', status: 'IN_PROGRESS', ...o }) as CounterSession;

describe('拆単 B2: 元へ戻すときに店員へ見せるもの', () => {
  it('🔴 誰も触っていなければ札を出さない（渡しただけの受付も）', () => {
    expect(splitReturnImpact([], []).needsCard).toBe(false);
    expect(splitReturnImpact([s({ status: 'PENDING' })], [s({ status: 'PENDING' })]).needsCard).toBe(false);
  });
  it('🔴 2 人目が読み取り中なら札。署名の警告は出さない', () => {
    expect(splitReturnImpact([s({})], [])).toEqual({ needsCard: true, childSession: true, originSigned: false, voidNos: [] });
  });
  it('🔴 1 人目が署名済みなら署名の警告', () => {
    expect(splitReturnImpact([], [s({ status: 'COMPLETED', signedAt: 'x' })]).originSigned).toBe(true);
    expect(splitReturnImpact([], [s({ status: 'COMPLETED', collectedAt: 'x' })]).originSigned).toBe(true);
    expect(splitReturnImpact([], [s({})]).originSigned).toBe(false);
  });
  it('🔴 署名を捨てる合図は受け取り前の受付も残さない（新規は KEEP する）', () => {
    expect(counterAfterSplitReturn(s({ signedAt: 'x' }))).toBe('FORGET');
    expect(counterAfterSplitReturn(s({ collectedAt: 'x' }))).toBe('RELEASE');
    expect(counterAfterSplitReturn(s({ collectedAt: 'x', slipId: 3 }))).toBe('FORGET');
  });
});
