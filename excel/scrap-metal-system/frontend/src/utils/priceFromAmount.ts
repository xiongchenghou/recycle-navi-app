import { calcItemAmount } from './calculation';

/**
 * 金額から単価を逆算する（金額直接入力の実現手段）。
 *
 * 現場では「この山まとめて 5,000 円」のように金額が先に決まることがある。
 * ただし金額そのものを自由記入にすると、伝票に「19kg × ¥120 = ¥2,500」のような
 * 矛盾が印字され、後端も金額を再計算して上書きするため保存値とズレる。
 * そこで金額欄への入力は「単価の逆算」として扱い、
 * 金額は常に floor(正味 × 単価) の計算結果であり続けるようにする。
 *
 * 単価は 0.01 円刻み（DB 列 DECIMAL(10,2) と入力フィルタに合わせる）。
 * その粒度では作れない金額（1 円差が残る場合）は exact=false で返し、
 * 呼び出し側が利用者に差額を提示する。
 */

/** 単価の絶対値上限。後端 validateItemRanges・DTO の @DecimalMax と同値 */
const MAX_UNIT_PRICE = 9_999_999;

export type PriceFromAmountResult =
  | {
      ok: true;
      /** 逆算した単価（2 桁丸め済み） */
      price: number;
      /** その単価で実際に得られる金額 = floor(正味 × 単価) */
      achievedAmount: number;
      /** achievedAmount === 目標金額 か */
      exact: boolean;
    }
  | {
      ok: false;
      reason: 'NET_ZERO' | 'PRICE_OUT_OF_RANGE';
    };

export function derivePriceFromAmount(
  netWeight: number,
  targetAmount: number,
  applyFiveYenRounding = false
): PriceFromAmountResult {
  if (!Number.isFinite(netWeight) || netWeight <= 0) {
    return { ok: false, reason: 'NET_ZERO' };
  }
  if (!Number.isFinite(targetAmount)) {
    return { ok: false, reason: 'PRICE_OUT_OF_RANGE' };
  }

  const raw = targetAmount / netWeight;
  if (Math.abs(raw) > MAX_UNIT_PRICE) {
    return { ok: false, reason: 'PRICE_OUT_OF_RANGE' };
  }

  // 2 桁丸めの近傍を試し、floor(正味 × 単価) が目標に最も近い単価を選ぶ。
  // 判定には画面・後端と同じ calcItemAmount を使う（丸め口径を分裂させない）。
  const base = Math.round(raw * 100);
  let best: { price: number; achieved: number } | null = null;
  for (const cents of [base - 1, base, base + 1, base + 2]) {
    const price = cents / 100;
    if (Math.abs(price) > MAX_UNIT_PRICE) continue;
    const achieved = calcItemAmount(netWeight, price, applyFiveYenRounding);
    if (
      best === null ||
      Math.abs(achieved - targetAmount) < Math.abs(best.achieved - targetAmount)
    ) {
      best = { price, achieved };
    }
    if (achieved === targetAmount) break;
  }
  if (best === null) {
    return { ok: false, reason: 'PRICE_OUT_OF_RANGE' };
  }

  // -0 を 0 に正規化
  const price = best.price === 0 ? 0 : best.price;
  return {
    ok: true,
    price,
    achievedAmount: best.achieved,
    exact: best.achieved === targetAmount,
  };
}

/** 単価を入力欄用の文字列にする（120 → "120"、120.26 → "120.26"、浮動小数ゴミを残さない） */
export function priceToInputString(price: number): string {
  const rounded = Math.round(price * 100) / 100;
  return String(rounded === 0 ? 0 : rounded);
}
