import { describe, expect, it } from 'vitest';
import { counterIdentityPending, handleCounterIdentityPending, isCounterIdentitySameConflict } from './counterPendingIdentity';

const resolution = (outcome: string) => JSON.stringify({ outcome });

describe('待認の判定（後端 CounterPendingIdentityService.pending と同じ口径）', () => {
  it('待認の受付は真', () => {
    expect(counterIdentityPending({ status: 'COMPLETED', identityResolution: resolution('PENDING_PC_IDENTITY') })).toBe(true);
    expect(counterIdentityPending({ status: 'EXPIRED', identityResolution: resolution('PENDING_PC_IDENTITY') })).toBe(true);
  });
  it('🔴 取消の受付は待認ではない（伝票は受付が無かった扱い・A 審 P1-②）', () => {
    expect(counterIdentityPending({ status: 'CANCELLED', identityResolution: resolution('PENDING_PC_IDENTITY') })).toBe(false);
  });
  it('決まった・別の結果・読めない資料は偽', () => {
    expect(counterIdentityPending({ status: 'COMPLETED', identityResolution: resolution('ONE') })).toBe(false);
    expect(counterIdentityPending({ status: 'COMPLETED', identityResolution: '{broken' })).toBe(false);
    expect(counterIdentityPending({ status: 'COMPLETED', identityResolution: null })).toBe(false);
    expect(counterIdentityPending(null)).toBe(false);
  });
});

describe('印刷の入口が共通で呼ぶ handleCounterIdentityPending', () => {
  const pending = { response: { status: 409, data: { code: 'COUNTER_IDENTITY_PENDING' } } };
  it('待認の門だけを拾い、開単の画面で決める案内を返す', () => {
    expect(handleCounterIdentityPending(pending)).toBe('counterIdentity.pendingElsewhere');
    expect(handleCounterIdentityPending({ response: { status: 409, data: { code: 'OTHER' } } })).toBeNull();
    expect(handleCounterIdentityPending(new Error('network'))).toBeNull();
  });
  it('「この方」の食い違い 409 を見分ける', () => {
    expect(isCounterIdentitySameConflict({ response: { data: { code: 'COUNTER_IDENTITY_SAME_CONFLICT' } } })).toBe(true);
    expect(isCounterIdentitySameConflict(pending)).toBe(false);
  });
});
