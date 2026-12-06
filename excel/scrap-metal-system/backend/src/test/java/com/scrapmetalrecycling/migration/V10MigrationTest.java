package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V10マイグレーション（現場運用 F3）の構造ガード
 *
 * - weighing_cards は UNIQUE(business_date, temp_no) で日毎連番（T-001）を保証
 * - weighing_card_lines の重量は現場計量の1桁小数（DECIMAL(10,1)）
 * - settlement_batches.batch_no は UNIQUE（B-YYYYMMDD-NNN）
 * - slips.settlement_batch_id は NULL許容（バッチは台帳の並行経路ではない）
 * - slip_print_snapshots は UNIQUE(slip_id, version) で版管理
 * - print_tasks は status 索引付き（バッジポーリング用）
 * - schema.sql（新規インストール用）にも同じDDLがミラーされている
 * - すべて冪等DDL（IF NOT EXISTS / 破壊的操作なし）
 */
@DisplayName("V10マイグレーション: 現場運用テーブル（F3）")
class V10MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v10() throws IOException {
        return load("/db/migration/V10__field_operations.sql");
    }

    @Test
    @DisplayName("V10: 計量カードは (business_date, temp_no) 一意 + ステータス既定 OPEN")
    void weighingCardStructure() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS weighing_cards")
                .contains("UNIQUE (business_date, temp_no)")
                .contains("status VARCHAR(20) NOT NULL DEFAULT 'OPEN'")
                .contains("merged_into_card_id BIGINT")
                .contains("cancel_reason VARCHAR(200)");
    }

    @Test
    @DisplayName("V10: 計量明細の重量は1桁小数kg（DECIMAL(10,1)）で (card_id, line_no) 索引付き")
    void weighingCardLineStructure() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS weighing_card_lines")
                .contains("gross_weight DECIMAL(10,1)")
                .contains("tare_weight DECIMAL(10,1)")
                .contains("net_weight DECIMAL(10,1)")
                .contains("est_amount DECIMAL(14,0)")
                .contains("weight_source VARCHAR(10) DEFAULT 'MANUAL'")
                .contains("ON weighing_card_lines(card_id, line_no)");
    }

    @Test
    @DisplayName("V10: 精算バッチは batch_no 一意（B-YYYYMMDD-NNN）")
    void settlementBatchStructure() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS settlement_batches")
                .contains("UNIQUE (batch_no)")
                .contains("total_amount DECIMAL(14,0)")
                .contains("total_net_weight DECIMAL(12,1)");
    }

    @Test
    @DisplayName("V10: slips.settlement_batch_id を NULL許容で追加 + 索引")
    void slipsSettlementBatchColumn() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS settlement_batch_id BIGINT")
                .contains("ON slips(settlement_batch_id)");
        // NOT NULL を付けない（既存伝票・非バッチ伝票は NULL のまま）
        assertThat(sql).doesNotContain("settlement_batch_id BIGINT NOT NULL");
    }

    @Test
    @DisplayName("V10: 印刷スナップショットは (slip_id, version) 一意で JSON を TEXT 保存")
    void printSnapshotStructure() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS slip_print_snapshots")
                .contains("UNIQUE (slip_id, version)")
                .contains("snapshot_json TEXT NOT NULL")
                .contains("company_settings_json TEXT");
    }

    @Test
    @DisplayName("V10: 印刷ログ・印刷タスク（status既定FAILED + status索引）")
    void printLogAndTaskStructure() throws IOException {
        String sql = v10();
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS print_logs")
                .contains("CREATE TABLE IF NOT EXISTS print_tasks")
                .contains("status VARCHAR(20) NOT NULL DEFAULT 'FAILED'")
                .contains("ON print_tasks(status)");
    }

    @Test
    @DisplayName("V10は冪等DDLのみ（IF NOT EXISTS / 破壊的操作なし）")
    void idempotentDdl() throws IOException {
        String sql = v10();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV10の全テーブルがミラーされている")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("CREATE TABLE IF NOT EXISTS weighing_cards")
                .contains("UNIQUE (business_date, temp_no)")
                .contains("CREATE TABLE IF NOT EXISTS weighing_card_lines")
                .contains("CREATE TABLE IF NOT EXISTS settlement_batches")
                .contains("UNIQUE (batch_no)")
                .contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS settlement_batch_id BIGINT")
                .contains("CREATE TABLE IF NOT EXISTS slip_print_snapshots")
                .contains("UNIQUE (slip_id, version)")
                .contains("CREATE TABLE IF NOT EXISTS print_logs")
                .contains("CREATE TABLE IF NOT EXISTS print_tasks");
    }
}
