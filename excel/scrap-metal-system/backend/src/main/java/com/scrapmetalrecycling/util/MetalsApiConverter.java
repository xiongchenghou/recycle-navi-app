package com.scrapmetalrecycling.util;

import java.math.BigDecimal;
import java.math.RoundingMode;

/**
 * metals-api.com の応答を ¥/kg に直す純関数。
 *
 * <p><b>単位の較正（2026-08-03 実測）</b> — ここを誤ると画面の建値がまるごと誤る。</p>
 *
 * <p>metals-api は全金属を<b>トロイオンス</b>建てで返す（金銀の慣習を卑金属にも適用している）。
 * さらに base=USD のとき rates は「1 USD で買える量」なので、価格は <b>1/rates</b>。
 * ダッシュボードの NOTE にある通りで、応答内の USDXCU 等と突き合わせて確認済み:</p>
 *
 * <pre>
 *   rates.XCU = 2.4418  →  1/2.4418 = 0.4095 USD/ozt = USDXCU ✓
 *   0.4095 ÷ 0.0311035 × 156.5 JPY/USD ≒ ¥2,061/kg  （JX建値 ¥2,280 と整合。差は国内プレミアム）
 *   rates.ALU = 10.064  →  0.0994 USD/ozt → ¥500/kg  （アルミ地金と整合）
 * </pre>
 *
 * <p><b>base=JPY は使わない。</b>実測で XCU は「価格そのもの」(64.08 = ¥64.08/ozt)、
 * ALU は「1円で買える量」(0.0643 → 1/0.0643 = ¥15.55/ozt) と、
 * <b>金属ごとに向きが逆</b>だった。どちらか一方に合わせると他方が数百倍狂う。
 * base=USD + 同レスポンスの JPY レートで自前換算する。</p>
 */
public final class MetalsApiConverter {

    /** 1 トロイオンス = 31.1034768 g */
    public static final BigDecimal KG_PER_TROY_OUNCE = new BigDecimal("0.0311034768");

    private MetalsApiConverter() {
    }

    /**
     * base=USD の rates 値から USD/トロイオンス を得る（= 1/rates）。
     *
     * @throws IllegalArgumentException rates が 0 以下（API 異常応答）
     */
    public static BigDecimal usdPerTroyOunce(BigDecimal usdBaseRate) {
        if (usdBaseRate == null || usdBaseRate.signum() <= 0) {
            throw new IllegalArgumentException("metals-api の rates が不正です: " + usdBaseRate);
        }
        return BigDecimal.ONE.divide(usdBaseRate, 10, RoundingMode.HALF_UP);
    }

    /**
     * base=USD の金属 rates と 同レスポンスの JPY レート（1 USD = jpyPerUsd 円）から ¥/kg。
     * 建値は ¥/kg の整数感覚で扱われるので小数2桁に丸める。
     */
    public static BigDecimal jpyPerKg(BigDecimal usdBaseRate, BigDecimal jpyPerUsd) {
        if (jpyPerUsd == null || jpyPerUsd.signum() <= 0) {
            throw new IllegalArgumentException("USDJPY レートが不正です: " + jpyPerUsd);
        }
        // (1/rates) [USD/ozt] × jpyPerUsd [JPY/USD] ÷ 0.0311 [kg/ozt] = JPY/kg
        return usdPerTroyOunce(usdBaseRate)
                .multiply(jpyPerUsd)
                .divide(KG_PER_TROY_OUNCE, 2, RoundingMode.HALF_UP);
    }

    /**
     * 妥当性の見張り。単位の取り違えは値が数百倍ずれるので、
     * 「金属としてあり得る ¥/kg か」の粗い範囲で弾く。
     * 範囲外は保存せずエラーにする — 誤った建値を1日画面に出すより止まる方が安い。
     */
    public static boolean plausibleJpyPerKg(String metalType, BigDecimal jpyPerKg) {
        if (jpyPerKg == null || jpyPerKg.signum() <= 0) return false;
        double v = jpyPerKg.doubleValue();
        return switch (metalType) {
            case "COPPER" -> v >= 500 && v <= 10_000;      // 銅: 実勢 ¥1,000〜3,000/kg
            case "ALUMINUM" -> v >= 100 && v <= 3_000;     // アルミ地金: ¥300〜800/kg
            case "NICKEL" -> v >= 1_000 && v <= 20_000;    // ニッケル: ¥2,000〜7,000/kg
            case "ZINC" -> v >= 100 && v <= 3_000;         // 亜鉛: ¥300〜700/kg
            case "LEAD" -> v >= 100 && v <= 3_000;         // 鉛: ¥300〜600/kg
            case "IRON" -> v >= 10 && v <= 500;            // 鉄鉱石換算: ¥30〜120/kg
            default -> v > 0 && v <= 100_000;
        };
    }
}
