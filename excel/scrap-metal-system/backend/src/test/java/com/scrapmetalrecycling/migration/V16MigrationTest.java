package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V16マイグレーション（現場計量の撤去 + FIELD_OPERATOR 退役）の構造ガード
 *
 * <p>伝票入力画面が「情報が揃う前から入力を始める」流れを既に完全支援しており、
 * 計量カードは同じ仕事を二段に分けるだけの余計な中間層だった（業主確認済み・
 * 本番実績 0 件）。F6 で撤去する。
 *
 * <ul>
 *   <li>削除は計量カード系 3 テーブル + 2 列に限る</li>
 *   <li>印刷スナップショット系（通常伝票の印刷が使用中）には触れない</li>
 *   <li>FIELD_OPERATOR アカウントは無効化するが行は消さない（監査）</li>
 *   <li>V15 以前のファイルには一切触れない</li>
 * </ul>
 */
@DisplayName("V16マイグレーション: 現場計量の撤去（F6）")
class V16MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v16() throws IOException {
        return load("/db/migration/V16__remove_field_operations.sql");
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String v16Statements() throws IOException {
        return v16().lines()
                .filter(line -> !line.stripLeading().startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    @Test
    @DisplayName("V16: 計量カード系 3 テーブルと 2 列だけを削除する")
    void dropsExactlyTheFieldOperationTables() throws IOException {
        String sql = v16Statements();
        assertThat(sql)
                .contains("DROP TABLE IF EXISTS weighing_card_lines")
                .contains("DROP TABLE IF EXISTS weighing_cards")
                .contains("DROP TABLE IF EXISTS settlement_batches")
                .contains("ALTER TABLE slips DROP COLUMN IF EXISTS settlement_batch_id")
                .contains("ALTER TABLE print_tasks DROP COLUMN IF EXISTS settlement_batch_id");
        // DROP TABLE はちょうど3つ、DROP COLUMN はちょうど2つ — それ以上の破壊は書かない
        assertThat(countOf(sql, "DROP TABLE")).isEqualTo(3);
        assertThat(countOf(sql, "DROP COLUMN")).isEqualTo(2);
    }

    @Test
    @DisplayName("V16: 印刷スナップショット系（通常印刷が使用中）には触れない")
    void doesNotTouchPrintInfrastructure() throws IOException {
        String sql = v16Statements();
        assertThat(sql).doesNotContain("slip_print_snapshots");
        assertThat(sql).doesNotContain("print_logs");
        assertThat(sql).doesNotContain("DROP TABLE IF EXISTS print_tasks");
    }

    @Test
    @DisplayName("V16: FIELD_OPERATOR は無効化のみ（行を消さない・他ロールに触れない）")
    void retiresFieldOperatorWithoutDeleting() throws IOException {
        String sql = v16Statements();
        assertThat(sql).contains("UPDATE operators SET active = FALSE WHERE role = 'FIELD_OPERATOR'");
        assertThat(sql.toUpperCase()).doesNotContain("DELETE FROM OPERATORS");
        // ADMIN/OPERATOR を巻き込む書き方（role IN (...) や無条件 UPDATE）ではないこと
        assertThat(countOf(sql, "UPDATE operators")).isEqualTo(1);
    }

    @Test
    @DisplayName("V16: 業務データを削らない（伝票・顧客・現金系に触れない）")
    void doesNotTouchBusinessData() throws IOException {
        String sql = v16Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP TABLE IF EXISTS SLIPS");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("CUSTOMERS");
        assertThat(sql).doesNotContain("CASH_");
    }

    @Test
    @DisplayName("V16: 既存のマイグレーション（V1〜V15）には手を入れない")
    void doesNotTouchEarlierMigrations() throws IOException {
        // V10 は従来どおり存在し、テーブル作成の記述もそのまま（履歴は不変）
        assertThat(load("/db/migration/V10__field_operations.sql"))
                .contains("CREATE TABLE IF NOT EXISTS weighing_cards");
        assertThat(load("/db/migration/V15__slip_item_category_backfill_rescue.sql"))
                .contains("UPDATE slip_items si");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV16がミラーされている")
    void schemaSqlMirror() throws IOException {
        assertThat(load("/schema.sql"))
                .contains("V16: 現場計量（計量カード/一括精算）の撤去");
    }

    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
            count++;
        }
        return count;
    }
}
