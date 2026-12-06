package com.scrapmetalrecycling.util;

import java.math.BigDecimal;

/**
 * 収入印紙（印紙税）が要る伝票かどうかの唯一の判定。
 *
 * <p><b>なぜ1箇所に集めたか。</b> 2026-08-16、¥9,880 の仕入伝票に
 * 「収入印紙(5万円超)」の貼付枠が印字されていた（大王の指摘）。原因は
 * <b>枠の描画だけ金額を一度も見ていなかった</b>こと — 同じ紙の脚注
 * （印紙代のご負担）は金額で正しく抑止されていたので、<b>同じ伝票の中で
 * 判定が2つに割れていた</b>。判定をここへ出し、枠・脚注・画面の警告が
 * 同じ関数を通るようにする。</p>
 *
 * <p><b>境目は「5万円以上」。</b> 印紙税法 別表第一 第17号の非課税は
 * 「記載された受取金額が5万円<b>未満</b>」なので、<b>ちょうど5万円は課税</b>される。
 * 従来のコードは枠・脚注・画面のいずれも {@code > 50000} で、
 * ちょうど5万円の伝票を取りこぼしていた（＝印紙を貼り忘れる側の誤り）。</p>
 */
public final class StampDutyRule {

    private StampDutyRule() {}

    /** 課税の下限。この額を含めて上が課税対象 */
    public static final BigDecimal TAXABLE_FROM = new BigDecimal("50000");

    /**
     * 印紙代として客へ渡す現金から差し引く額（円）。5 万円以上の現金仕入で<b>束に 1 回</b>。
     * 前端の {@code STAMP_DUTY_AMOUNT}（utils/slipCashAdjustments.ts）と同じ値 —— 日結の「実付額」はこの額で計算し、
     * 画面もこの額で見せる。変えるときは両方（`StampDutyDeductionConstantTest` が前端の定数との一致を見ている）。
     */
    public static final BigDecimal DEDUCTION = new BigDecimal("200");

    /**
     * 収入印紙が要るか。
     *
     * <p>金額は税込合計（実際に受け取る金）で判定する。{@code null}（金額未確定）は
     * 「要らない」側へ倒す — 判らないのに枠を刷ると、今回と同じ誤印字になる。</p>
     */
    public static boolean required(BigDecimal totalAmount) {
        return totalAmount != null && totalAmount.compareTo(TAXABLE_FROM) >= 0;
    }
}
