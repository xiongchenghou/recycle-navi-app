package com.scrapmetalrecycling.util;

import java.math.BigDecimal;

/**
 * 伝票明細の格（総重量／皮重）の大秤の出所（大秤データ活用 第 3 条・裁定 251〔仮番〕・V203）。
 *
 * <p>画面が送ってきた出所を<b>保存してよい形へ揃えるだけ</b>。判断（どの格が秤から来たか）は画面の
 * {@code utils/scaleSource.ts} が持つ。ここでは怪しい値を黙って落とす —— 出所は札を出すための付け足しで、
 * これのせいで伝票の保存を止めてはならない（大王「宁可记错，也不能挡营业」）。</p>
 *
 * <ul>
 *   <li>source は TRUCK／COPY だけ。他・空なら出所なし（3 つとも NULL）</li>
 *   <li>value は 0 超〜99999.9（総重量の検査と同じ上限）。外れたら NULL。COPY で手で直した後は NULL が正しい</li>
 *   <li>takeId は TRUCK で正の数のときだけ</li>
 * </ul>
 */
public final class SlipItemScaleSource {
    public static final String TRUCK = "TRUCK";
    public static final String COPY = "COPY";
    private static final BigDecimal MAX = new BigDecimal("99999.9");

    public record Source(String source, BigDecimal value, Long takeId) {
        public static final Source NONE = new Source(null, null, null);
    }

    private SlipItemScaleSource() {}

    public static Source of(String source, BigDecimal value, Long takeId) {
        String s = source == null ? "" : source.trim().toUpperCase(java.util.Locale.ROOT);
        if (!TRUCK.equals(s) && !COPY.equals(s)) return Source.NONE;
        BigDecimal v = value != null && value.signum() > 0 && value.compareTo(MAX) <= 0 ? value : null;
        if (TRUCK.equals(s) && v == null) return Source.NONE; // 秤の数の無い「秤から」は札にならない
        Long id = TRUCK.equals(s) && takeId != null && takeId > 0 ? takeId : null;
        return new Source(s, v, id);
    }
}
