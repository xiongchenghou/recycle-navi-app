package com.scrapmetalrecycling.util;

/**
 * 取引履歴の検索・集計が共有する SQL 断片。別名なしの {@code slips} に対して書く
 * （MyBatis-Plus の wrapper は {@code FROM slips} をそのまま出すため）。
 *
 * <p>注意: wrapper の中に {@code ->>} や波括弧を書かない（{@code {0}} の置換と衝突し、
 * ページングの COUNT 解析も壊れうる）。</p>
 */
public final class SlipSearchSql {

    private SlipSearchSql() {}

    /**
     * 「金額に数える伝票」。仕入は印刷済み以降（作廃と下書きは数えない）、販売は計上済みで作廃でない。
     * 下書き（SAVED）はまだ金が動いていないので、金額・件数・正味に入れない
     * （2026-08-11 業主確認。{@code MapperSqlScopeTest} が同じ口径を固定している）。
     */
    public static final String IN_TOTALS =
            "((COALESCE(slips.slip_type,'PURCHASE') = 'PURCHASE'"
            + " AND COALESCE(slips.status,'SAVED') NOT IN ('VOID','SAVED'))"
            + " OR (slips.slip_type = 'SALE' AND slips.sale_confirmed_at IS NOT NULL"
            + " AND COALESCE(slips.status,'SAVED') <> 'VOID'))";

    /** 正味はあるのに明細が 1 行も無い（作廃を除く） */
    public static final String MISSING_DETAIL =
            "(COALESCE(slips.status,'SAVED') <> 'VOID' AND COALESCE(slips.total_net_weight,0) <> 0"
            + " AND NOT EXISTS (SELECT 1 FROM slip_items si WHERE si.slip_id = slips.id))";
}
