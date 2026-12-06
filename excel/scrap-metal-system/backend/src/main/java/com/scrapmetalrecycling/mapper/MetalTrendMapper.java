package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Mapper;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/**
 * お客様に見せる「相場のうごき」頁（大王 2026-11-19 問答卡）の材料。読むだけ。
 *
 * <p>🔴 この mapper の結果は<b>ログインなしの口</b>へ出る。だから SELECT する列そのものを絞ってある:
 * 相場は日付と円/kg だけ（ドル建て・為替・操作者・メモを読まない）、品目は官网で公開済みの物だけ
 * （{@code website_public_active}）で、掛率・加工費・売価・ダスト率を読まない。
 * 列を足すときは「同業者に見られてよいか」を先に決める。</p>
 */
@Mapper
public interface MetalTrendMapper {

    /**
     * 1 系統の日ごとの円/kg（同じ日に複数あれば最後に入った行）。日付昇順。
     * 🔴 source を必ず指定する —— 同じ metal_type に自社建値と LME 換算の 2 口径が住んでいる。
     */
    @Select("SELECT DISTINCT ON (price_date) price_date, domestic_price FROM market_prices "
            + "WHERE metal_type = #{metalType} AND source = #{source} "
            + "AND price_date >= #{from} AND price_date <= #{to} AND domestic_price IS NOT NULL "
            + "ORDER BY price_date, id DESC")
    List<Map<String, Object>> series(@Param("metalType") String metalType, @Param("source") String source,
                                     @Param("from") LocalDate from, @Param("to") LocalDate to);

    /**
     * 官网で公開している、いま買っている品目。名前・並び・見せ方（単価／幅／店頭で）は官网と同じ物を使う
     * （{@code PriceCenterSyncService.SELECT_PUBLIC_PRODUCTS} と同じ COALESCE）。
     */
    @Select("SELECT id, COALESCE(NULLIF(BTRIM(website_display_name_ja), ''), name) AS name, name_en, name_zh, "
            + "category, unit, unit_price, website_display_mode, website_price_low, website_price_high "
            + "FROM products WHERE is_active = true AND website_public_active = true "
            + "ORDER BY COALESCE(website_sort_order, sort_order), id")
    List<Map<String, Object>> publicProducts();

    /**
     * 公開品目の、買取単価が実際に動いた履歴（古い順）。改名・分類替え・売価・統合などの監査行は除く
     * （{@link PriceHistoryMapper} と同じ除外）。
     */
    @Select("SELECT h.product_id, h.old_price, h.new_price, h.created_at FROM price_history h "
            + "JOIN products p ON p.id = h.product_id "
            + "WHERE p.is_active = true AND p.website_public_active = true "
            + "AND h.created_at >= #{since} "
            + "AND h.old_price IS NOT NULL AND h.new_price IS NOT NULL AND h.old_price IS DISTINCT FROM h.new_price "
            + "AND COALESCE(h.change_type, '') NOT IN ('RENAME', 'CATEGORY', 'SALE_PRICE', 'DEACTIVATE', 'ACTIVATE', 'MERGE', 'UNMERGE') "
            + "ORDER BY h.created_at, h.id")
    List<Map<String, Object>> priceChanges(@Param("since") LocalDateTime since);
}
