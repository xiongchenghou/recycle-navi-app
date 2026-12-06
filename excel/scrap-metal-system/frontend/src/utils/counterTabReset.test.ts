import { describe, expect, it } from 'vitest';
import { counterAfterSlipReset, counterRestoredAsCollected, counterRestoredBelongsToTab } from './counterTabReset';
import type { CounterSession } from '../api/counter';

const s = (over: Partial<CounterSession> = {}) => ({ id: 's1', status: 'COMPLETED', ...over }) as CounterSession;

/** 0 の決定 2026-09-27・A の査読 #416: 伝票を消したら、前の客の受付を次の客の伝票へ結ばない */
describe('counterAfterSlipReset —— 伝票を消した（新規・リセット）後の受付', () => {
  it('🔴 受け取った・まだ伝票に結び付いていない → タブから放す（次の客の伝票へ結ばない）', () => {
    expect(counterAfterSlipReset(s({ collectedAt: '2026-09-27T16:00:00' }))).toBe('RELEASE');
  });
  it('受け取って伝票に結び付いた → 画面からだけ外す（後端は既に結び付けを持つ）', () => {
    expect(counterAfterSlipReset(s({ collectedAt: '2026-09-27T16:00:00', slipId: 77 }))).toBe('FORGET');
  });
  it('🔴 まだ客が触っている（受け取っていない）→ そのまま（客の前で受付を消さない）', () => {
    expect(counterAfterSlipReset(s({ status: 'IN_PROGRESS' }))).toBe('KEEP');
    expect(counterAfterSlipReset(null)).toBe('KEEP');
  });
});

describe('counterRestoredBelongsToTab —— 同じタブ ID に残った前の客の受付（現場 1624・MOHAMMED）', () => {
  const collected = { collectedAt: '2026-10-07T17:00:00', plateNo: '6358', customerId: 11 };
  it('🔴 車号が違う → 別の客の受付。タブへ戻さない', () => {
    expect(counterRestoredBelongsToTab(s(collected), { plateNo: '1624', customerId: null })).toBe(false);
  });
  it('🔴 顧客が違う → 戻さない', () => {
    expect(counterRestoredBelongsToTab(s(collected), { plateNo: '6358', customerId: 22 })).toBe(false);
  });
  it('同じ車号・顧客、または片方が空 → 従来どおり戻す（再読込の復元を壊さない）', () => {
    expect(counterRestoredBelongsToTab(s(collected), { plateNo: '6358', customerId: 11 })).toBe(true);
    expect(counterRestoredBelongsToTab(s(collected), { plateNo: '', customerId: null })).toBe(true);
    expect(counterRestoredBelongsToTab(s({ ...collected, plateNo: '' }), { plateNo: '1624', customerId: null })).toBe(true);
  });
  it('🔴 リセット後の空タブ（車号・顧客なし）でも、リセットより前に収下した受付は戻さない／解析不能も戻さない', () => {
    const resetAt = Date.parse('2026-10-07T17:30:00');
    const empty = { plateNo: '', customerId: null, counterResetAt: resetAt };
    expect(counterRestoredBelongsToTab(s({ collectedAt: '2026-10-07T17:00:00', plateNo: '6358' }), empty)).toBe(false);
    expect(counterRestoredBelongsToTab(s({ collectedAt: 'not-a-date', plateNo: '6358' }), empty)).toBe(false);
    // リセット後に収下した自分の受付は戻す
    expect(counterRestoredBelongsToTab(s({ collectedAt: '2026-10-07T17:35:00', plateNo: '1624' }), empty)).toBe(true);
  });
  it('収下前・結び付け済みの受付は対象外（従来の流れのまま）', () => {
    expect(counterRestoredBelongsToTab(s({ status: 'IN_PROGRESS', plateNo: '6358' }), { plateNo: '1624' })).toBe(true);
    expect(counterRestoredBelongsToTab(s({ ...collected, slipId: 9 }), { plateNo: '1624' })).toBe(true);
  });
});

describe('counterRestoredAsCollected —— 再読込で戻った受付', () => {
  it('🔴 受け取り済みで戻ったら「受け取った受付」として持つ（保存で結び付けが走る）', () => {
    expect(counterRestoredAsCollected(s({ collectedAt: '2026-09-27T16:00:00' }))).toBe(true);
    expect(counterRestoredAsCollected(s({ status: 'IN_PROGRESS' }))).toBe(false);
    expect(counterRestoredAsCollected(s({ collectedAt: '2026-09-27T16:00:00', slipId: 77 }))).toBe(false);
  });
});
