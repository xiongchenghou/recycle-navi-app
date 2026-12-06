import { describe, expect, it } from 'vitest';
import { PHONE_PAD_KEY_MIN_PX, phonePadChromePx, phonePadKeyMinHeight } from './counterPhonePadFit';
import { COUNTER_COLUMN_DESIGN_PX } from './counterFlow';

describe('電話の鍵盤は本番 iPad（見える 663px）で 1 画面に収まる', () => {
  it.each([true, false])('withSkip=%s: 鍵 4 段を下限 72px にしても鍵以外と足して 663 以下', withSkip => {
    expect(phonePadChromePx(withSkip) + 4 * PHONE_PAD_KEY_MIN_PX).toBeLessThanOrEqual(COUNTER_COLUMN_DESIGN_PX);
  });

  it('本人の電話（「携帯電話も可」の行あり）は 368px・それ以外は 328px', () => {
    expect(phonePadChromePx(true)).toBe(368);
    expect(phonePadChromePx(false)).toBe(328);
  });

  it('CSS の式は同じ数を引く', () => {
    expect(phonePadKeyMinHeight(true)).toBe('clamp(72px, calc((100dvh - var(--counter-header-h, 0px) - 368px) / 4), 104px)');
    expect(phonePadKeyMinHeight(false)).toContain('- 328px) / 4)');
  });
});
