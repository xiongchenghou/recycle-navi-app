import { describe, it, expect } from 'vitest';
import { derivePriceFromAmount, priceToInputString } from './priceFromAmount';
import { calcItemAmount } from './calculation';

/**
 * 金額 → 単価の逆算。
 * 不変条件: ok の場合、achievedAmount は必ず calcItemAmount(net, price) と一致する
 * （＝画面・後端の再計算でズレない）。
 */
describe('derivePriceFromAmount — 金額から単価を逆算', () => {
  it('割り切れる: 19kg で ¥2,280 → 単価 ¥120（exact）', () => {
    const r = derivePriceFromAmount(19, 2280);
    if (!r.ok) throw new Error('ok であるべき');
    expect(r.price).toBe(120);
    expect(r.achievedAmount).toBe(2280);
    expect(r.exact).toBe(true);
  });

  it('小数単価になる: 19kg で ¥2,300 → 単価 ¥121.06（exact）', () => {
    const r = derivePriceFromAmount(19, 2300);
    if (!r.ok) throw new Error('ok であるべき');
    expect(r.achievedAmount).toBe(2300);
    expect(r.exact).toBe(true);
    // 不変条件: 再計算で同じ金額になる
    expect(calcItemAmount(19, r.price)).toBe(2300);
  });

  it('2桁単価では作れない金額: 3kg で ¥100 → 1円以内の近似(¥99 か ¥101)', () => {
    const r = derivePriceFromAmount(3, 100);
    if (!r.ok) throw new Error('ok であるべき');
    // 33.33 → 99 / 33.34 → 100.02→100? floor(3×33.34)=floor(100.02)=100 → 実は exact
    // calcItemAmount と同じ丸めで判定するのがこのテストの主旨
    expect(Math.abs(r.achievedAmount - 100)).toBeLessThanOrEqual(1);
    expect(calcItemAmount(3, r.price)).toBe(r.achievedAmount);
  });

  it('値引き行: 1kg で ¥-5,000 → 単価 ¥-5,000（exact）', () => {
    const r = derivePriceFromAmount(1, -5000);
    if (!r.ok) throw new Error('ok であるべき');
    expect(r.price).toBe(-5000);
    expect(r.achievedAmount).toBe(-5000);
    expect(r.exact).toBe(true);
  });

  it('負の金額で割り切れない: 19kg で ¥-2,300 → 近似しても再計算と一致', () => {
    const r = derivePriceFromAmount(19, -2300);
    if (!r.ok) throw new Error('ok であるべき');
    expect(Math.abs(r.achievedAmount - -2300)).toBeLessThanOrEqual(1);
    expect(calcItemAmount(19, r.price)).toBe(r.achievedAmount);
  });

  it('正味 0 では逆算できない', () => {
    const r = derivePriceFromAmount(0, 1000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('NET_ZERO');
  });

  it('正味が負でも逆算できない（重量域は非負が前提）', () => {
    expect(derivePriceFromAmount(-5, 1000).ok).toBe(false);
  });

  it('単価上限を超える金額は拒否: 0.1kg で ¥10,000,000', () => {
    const r = derivePriceFromAmount(0.1, 10_000_000);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe('PRICE_OUT_OF_RANGE');
  });

  it('金額 0 → 単価 0', () => {
    const r = derivePriceFromAmount(10, 0);
    if (!r.ok) throw new Error('ok であるべき');
    expect(r.price).toBe(0);
    expect(r.achievedAmount).toBe(0);
  });

  it('浮動小数の罠: 22.79kg で ¥2,279 → 単価 ¥100 ちょうど', () => {
    const r = derivePriceFromAmount(22.79, 2279);
    if (!r.ok) throw new Error('ok であるべき');
    expect(r.price).toBe(100);
    expect(r.exact).toBe(true);
  });
});

describe('priceToInputString', () => {
  it('整数は小数を付けない', () => {
    expect(priceToInputString(120)).toBe('120');
  });
  it('小数 2 桁まで', () => {
    expect(priceToInputString(121.06)).toBe('121.06');
  });
  it('浮動小数ゴミを残さない', () => {
    expect(priceToInputString(0.1 + 0.2)).toBe('0.3');
  });
  it('-0 は 0', () => {
    expect(priceToInputString(-0)).toBe('0');
  });
});
