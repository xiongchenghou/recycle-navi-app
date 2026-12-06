package com.scrapmetalrecycling.util;

/**
 * 品目の分類名の約束。{@code ★} で始まる名前（★お気に入り）は商品選択の並びのための箱で、<b>分類ではない</b>。
 * 本番で主档 1 件に入り込み、{@code slip_items.category} のスナップショットへ漏れた（集計と銅の判定が外れる）。
 */
public final class ProductCategoryName {

    /** 商品選択の固定の箱の接頭。前端 {@code PINNED_PREFIX} と同じ */
    public static final String PINNED_PREFIX = "★";

    private ProductCategoryName() {}

    public static boolean isPinnedGroup(String name) {
        return name != null && name.startsWith(PINNED_PREFIX);
    }
}
