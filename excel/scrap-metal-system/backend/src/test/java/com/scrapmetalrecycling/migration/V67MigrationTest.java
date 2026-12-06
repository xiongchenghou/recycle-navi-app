package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

@DisplayName("V67: 官网価格センターの展示方式・区間価格・商品級投影明細")
class V67MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    @Test
    @DisplayName("展示方式は4値 CHECK・既定 reference、区間は range のときだけ両値必須")
    void displayModeAndRangeColumnsAreFailClosed() {
        String sql = load("/db/migration/V67__website_display_mode_and_projection_state.sql");
        assertThat(sql)
                .contains("website_display_mode VARCHAR(16) NOT NULL DEFAULT 'reference'")
                .contains("CHECK (website_display_mode IN ('reference','highest','range','quote'))")
                // range ⟺ 両値同現かつ 1 ≤ low ≤ high ≤ 上界。片側だけの区間を DB が拒む
                .contains("website_price_low IS NOT NULL AND website_price_high IS NOT NULL")
                .contains("website_price_low >= 1 AND website_price_high >= website_price_low")
                // 非 range は両方 NULL 強制 — 表示されない幽霊区間を表に残さない
                .contains("website_display_mode <> 'range'")
                .contains("website_price_low IS NULL AND website_price_high IS NULL");
        // 取引列 unit_price は 1 文字も触らない（伝票計算・price_history の生命線）
        assertThat(sql).doesNotContain("unit_price =").doesNotContain("UPDATE products SET unit_price");
    }

    @Test
    @DisplayName("商品級回執キャッシュに投影明細列（PENDING/MATCHED/MISMATCH）が足される")
    void productStatusGainsProjectionDetail() {
        String sql = load("/db/migration/V67__website_display_mode_and_projection_state.sql");
        assertThat(sql)
                .contains("ALTER TABLE website_price_center_product_status")
                .contains("display_mode VARCHAR(16)")
                .contains("projection_state VARCHAR(16) NOT NULL DEFAULT 'PENDING'")
                .contains("mismatch_code VARCHAR(64)")
                .contains("mismatch_summary VARCHAR(240)")
                .contains("CHECK (projection_state IN ('PENDING','MATCHED','MISMATCH'))");
        // 全局状態機（V53 の 3 値）には値を足さない — RETRYING は伝送障害専用のまま
        assertThat(sql).doesNotContain("ck_website_price_center_sync_status");
    }

    @Test
    @DisplayName("V54 の公開表示トリガーは新3列も監視する形へ差し替えられる（命門）")
    void presentationTriggerWatchesTheNewColumns() {
        String sql = load("/db/migration/V67__website_display_mode_and_projection_state.sql");
        // 関数本体と AFTER UPDATE OF の列リストの両方に無いと、
        // 「展示方式だけ変えた保存が官网へ同期されない」静かな事故になる
        assertThat(sql)
                .contains("NEW.website_display_mode IS DISTINCT FROM OLD.website_display_mode")
                .contains("NEW.website_price_low IS DISTINCT FROM OLD.website_price_low")
                .contains("NEW.website_price_high IS DISTINCT FROM OLD.website_price_high")
                .contains("AFTER UPDATE OF website_display_name_ja, website_category, website_sort_order,")
                .contains("website_display_mode, website_price_low, website_price_high ON products")
                .contains("price_center_mark_snapshot_stale");
    }

    @Test
    @DisplayName("schema.sql も V54/V55/V67 の実行時形を写す（欠账の返済込み）")
    void schemaMirrorCatchesUp() {
        String schema = load("/schema.sql");
        // V54 の欠账（EntityColumnMappingTest の照合先が V53 で止まっていた）
        assertThat(schema)
                .contains("website_display_name_ja VARCHAR(240)")
                .contains("CREATE TABLE IF NOT EXISTS website_price_center_product_status")
                .contains("CREATE TABLE IF NOT EXISTS product_price_relations");
        // V67 本体
        assertThat(schema)
                .contains("website_display_mode VARCHAR(16) NOT NULL DEFAULT 'reference'")
                .contains("website_price_low BIGINT")
                .contains("projection_state VARCHAR(16) NOT NULL DEFAULT 'PENDING'")
                .contains("website_display_mode, website_price_low, website_price_high ON products");
    }
}
