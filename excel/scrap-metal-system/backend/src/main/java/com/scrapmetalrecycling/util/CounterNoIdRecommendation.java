package com.scrapmetalrecycling.util;

/**
 * 「証明書がない」の札で、どの道に「おすすめ」を付けるか（大王 2026-10-17「照草稿做」・草稿 v2）。
 *
 * <ul>
 *   <li>以前に読んだ表の写しが今使える個人客 → {@code STORED_COPY}（前回の写しを使う）</li>
 *   <li>法人の運転手 → {@code OPERATOR_INPUT}（代わりに打つ）</li>
 *   <li>新しいお客様・資料が無い → {@code CUSTOMER_INPUT}（客が書く）</li>
 * </ul>
 *
 * <p>🔴 <b>印を付けるだけ</b>。どの道も押せる（裁定 6「三条路并排放着随时可切」）。順に進ませない・自動で選ばない。</p>
 */
public final class CounterNoIdRecommendation {
    public static final String STORED_COPY = "STORED_COPY";
    public static final String CUSTOMER_INPUT = "CUSTOMER_INPUT";
    public static final String OPERATOR_INPUT = "OPERATOR_INPUT";

    private CounterNoIdRecommendation() {}

    public static String of(boolean storedCopyUsable, boolean corporateDriver) {
        if (storedCopyUsable) return STORED_COPY;
        if (corporateDriver) return OPERATOR_INPUT;
        return CUSTOMER_INPUT;
    }
}
