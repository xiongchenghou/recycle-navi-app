import { describe, it, expect } from 'vitest';
import { CARD_GUIDE_RATIO, MIN_PX_PER_MM } from './counterIdDocumentCapture';

/**
 * 🔴 「カードの実寸ちょうどに破線を置く」ための割合を釘で留める（大王 2026-09-17）。
 *
 * 実機 3 枚（3840x2160）から: カードは元画像の幅の 2585/3840 = 67.3%。
 * 映像は ID-1 比（1.583）の枠へ object-cover で入るので、16:9（1.778）の元画像は
 * 横が 1.583/1.778 = 89% しか見えない。よって枠の中では 67.3% ÷ 89% = 75.6%。
 *
 * この値がずれると、破線がカードから外れて「どこへ置けばいいか判らない」画面に戻る。
 */
describe('カード実寸の目印', () => {
  const SRC_W = 3840, CARD_W = 2585;          // 実測（3 枚の中央値 2580〜2585）
  const SRC_ASPECT = 16 / 9, BOX_ASPECT = 85.6 / 54;

  it('実測値から導いた割合と一致する', () => {
    const visibleWidthFraction = BOX_ASPECT / SRC_ASPECT;      // object-cover で横に見える割合
    const expected = (CARD_W / SRC_W) / visibleWidthFraction;
    expect(CARD_GUIDE_RATIO).toBeCloseTo(expected, 2);
  });

  it('高さ側から出しても同じ割合になる（同じ倍率なので当然そうなる＝検算）', () => {
    const CARD_H = 1632, SRC_H = 2160;
    expect(CARD_H / SRC_H).toBeCloseTo(CARD_GUIDE_RATIO, 2);
  });

  it('枠いっぱい（1.0）でも極小（<0.3）でもない —— どちらも目印として意味を失う', () => {
    expect(CARD_GUIDE_RATIO).toBeGreaterThan(0.5);
    expect(CARD_GUIDE_RATIO).toBeLessThan(0.95);
  });

  it('この配置なら 3840 の取り込みで下限を大きく超える', () => {
    const pxPerMm = (3840 * (CARD_GUIDE_RATIO * (BOX_ASPECT / SRC_ASPECT))) / 85.6;
    expect(pxPerMm).toBeGreaterThan(MIN_PX_PER_MM * 2);   // 実測 30.1 ＝ 2.5 倍
  });
});
