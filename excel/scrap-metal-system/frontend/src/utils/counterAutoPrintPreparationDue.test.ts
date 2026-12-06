import { describe, expect, it } from 'vitest';
import { counterAutoPrintPreparationDue, counterAutoPrintRetriesAfterCollect } from './counterAutoPrintPreparation';

describe('準備を走らせてよいか（65444: 収下を待って止まった便だけ、収下の後に 1 回）', () => {
  const none = new Set<string>(); const a = new Set(['a']);
  it('初めてなら走らせる（収下の前でも）', () => {
    expect(counterAutoPrintPreparationDue('a', none, none, false)).toBe(true);
    expect(counterAutoPrintPreparationDue('b', a, a, false)).toBe(true);
  });
  it('🔴 1 回試した便は、収下を待って止まった便が収下された時だけもう一度', () => {
    expect(counterAutoPrintPreparationDue('a', a, a, true)).toBe(true);
    expect(counterAutoPrintPreparationDue('a', a, a, false)).toBe(false);
    expect(counterAutoPrintPreparationDue('a', a, none, true)).toBe(false);
    expect(counterAutoPrintPreparationDue('a', a, new Set(['b']), true)).toBe(false);
  });
});

describe('収下の後の試し直しは 1 回だけ（A 審査 2026-11-25: 住所が空の受付で回り続けた）', () => {
  it('最初の回が、この受付の収下待ちで止まったときだけ待ちに入れる', () => {
    expect(counterAutoPrintRetriesAfterCollect(true, 'r1', 'r1')).toBe(true);
    expect(counterAutoPrintRetriesAfterCollect(true, 'r2', 'r1')).toBe(false);
    expect(counterAutoPrintRetriesAfterCollect(true, null, 'r1')).toBe(false);
  });
  it('🔴 試し直しの回では二度と入れない', () => {
    expect(counterAutoPrintRetriesAfterCollect(false, 'r1', 'r1')).toBe(false);
  });
});
