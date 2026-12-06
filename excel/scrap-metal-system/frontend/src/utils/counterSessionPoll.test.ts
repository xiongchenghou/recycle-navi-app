import { describe, it, expect } from 'vitest';
import {
  decideCounterSessionPoll,
  COUNTER_SESSION_POLL_FALLBACK_MS,
} from './counterSessionPoll';

describe('decideCounterSessionPoll — 次の要求までの間合い', () => {
  it('版を持っていれば即座に出し直す（後端が握って待つ）', () => {
    expect(decideCounterSessionPoll({ version: 'abc', failed: false }))
      .toEqual({ delayMs: 0, why: 'long-poll' });
  });

  it('後端が版を返さない便は従来の 2 秒巡回へ落ちる', () => {
    for (const version of [null, '']) {
      expect(decideCounterSessionPoll({ version, failed: false }))
        .toEqual({ delayMs: COUNTER_SESSION_POLL_FALLBACK_MS, why: 'no-version' });
    }
  });

  /**
   * 🔴 失敗の判定を**消すと**、後端が落ちている間ずっと `delayMs: 0` を返し続け、
   * 倒れた後端へ全速力で叩き続ける（変異で赤くなることを確認済み）。
   *
   * ⚠️ これは「失敗なら待つ」の試験であって**順序の守衛ではない** ——
   * 2 つの判定はどちらが先でも返る `delayMs` が同じなので、
   * 入れ替える変異では赤くならない（実測 2026-09-20）。
   */
  it('🔴 失敗したら、版を持っていても待つ', () => {
    expect(decideCounterSessionPoll({ version: 'abc', failed: true }))
      .toEqual({ delayMs: COUNTER_SESSION_POLL_FALLBACK_MS, why: 'failed' });
  });

  it('従来の巡回間隔は 2 秒のまま（既存の挙動を変えない）', () => {
    expect(COUNTER_SESSION_POLL_FALLBACK_MS).toBe(2_000);
  });
});
