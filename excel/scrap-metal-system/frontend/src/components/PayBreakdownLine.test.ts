import { describe, expect, it } from 'vitest';
import { translate } from '../i18n';
import { payBreakdownText } from './PayBreakdownLine';

const b = { bundleTotal: null, stamp: 200, gomi: 6000, result: { kind: 'cash' as const, amount: 164800 } };

describe('payBreakdownText — PC 開単と受付 iPad で同じ文言（裁定 152〔仮番〕）', () => {
  it.each([
    ['ja-JP', '印紙税 −¥200・ゴミ −¥6,000 → 現金交付 ¥164,800'],
    ['zh-CN', '印花税 −¥200 · 垃圾 −¥6,000 → 现金交付 ¥164,800'],
    ['en-US', 'Revenue stamp −¥200 · Garbage −¥6,000 → Cash paid ¥164,800'],
  ] as const)('%s', (locale, expected) => {
    expect(payBreakdownText(b, (key, params) => translate(locale, key, params))).toBe(expected);
  });
  it('無い項目は出さない・続き伝票は束の合計を頭に', () => {
    const t = (key: Parameters<typeof translate>[1], params?: Parameters<typeof translate>[2]) => translate('ja-JP', key, params);
    expect(payBreakdownText({ bundleTotal: 80000, stamp: 200, gomi: null, result: { kind: 'cash', amount: 79800 } }, t))
      .toBe('束の合計 ¥80,000：印紙税 −¥200 → 現金交付 ¥79,800');
  });
});
