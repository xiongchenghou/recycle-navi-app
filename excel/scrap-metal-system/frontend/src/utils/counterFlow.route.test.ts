import { describe, expect, it } from 'vitest';
import { counterProgress, counterRouteSegments } from './counterFlow';

/** G5: 「2 / 4」を名前つきの 4 段へ */
describe('counterRouteSegments', () => {
  const states = (p: { current: number; total: number }) => counterRouteSegments(p).map(s => `${s.key}:${s.state}`);

  it('個人の確認頁 = 証明書は済・確認がいま・署名と明細はこの先', () => {
    expect(states(counterProgress('PROFILE', 'confirm', 'INDIVIDUAL', false))).toEqual(
      ['scan:done', 'confirm:current', 'signature:upcoming', 'details:upcoming']);
  });

  it('最初の頁と最後の頁', () => {
    expect(states({ current: 1, total: 4 })).toEqual(['scan:current', 'confirm:upcoming', 'signature:upcoming', 'details:upcoming']);
    expect(states(counterProgress('DETAILS', 'scan', 'INDIVIDUAL', false))).toEqual(
      ['scan:done', 'confirm:done', 'signature:done', 'details:current']);
  });

  it('法人の簡易受付は署名・明細の 2 段だけ', () => {
    expect(states(counterProgress('SIGNATURE', 'scan', 'CORPORATE', false, 'CORPORATE_QUICK'))).toEqual(
      ['signature:current', 'details:upcoming']);
    expect(states(counterProgress('DETAILS', 'scan', 'CORPORATE', false, 'CORPORATE_QUICK'))).toEqual(
      ['signature:done', 'details:current']);
  });

  it('化けた total でも 1〜4 段に収める', () => {
    expect(counterRouteSegments({ current: 1, total: 9 })).toHaveLength(4);
    expect(counterRouteSegments({ current: 1, total: 0 })).toHaveLength(1);
  });
});
