package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V8マイグレーション（税理士月次報告センター）の構造ガード
 *
 * - monthly_tax_reports は UNIQUE(year_month, version) でバージョン一意
 * - monthly_tax_report_files は BYTEA でファイル本体をDB保存
 *   （デプロイをまたいだ再ダウンロード・再現性のため）
 * - schema.sql（新規インストール用）にも同じテーブルがミラーされている
 * - すべて冪等DDL（IF NOT EXISTS）
 */
@DisplayName("V8マイグレーション: 税理士月次報告テーブル")
class V8MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("V8: レポート表は (year_month, version) 一意 + ステータス既定 GENERATED")
    void reportTableStructure() throws IOException {
        String sql = load("/db/migration/V8__monthly_tax_reports.sql");
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS monthly_tax_reports")
                .contains("UNIQUE (year_month, version)")
                .contains("status VARCHAR(30) NOT NULL DEFAULT 'GENERATED'")
                .contains("correction_reason TEXT")
                .contains("check_result_json TEXT")
                .contains("source_snapshot_hash VARCHAR(64)");
    }

    @Test
    @DisplayName("V8: ファイル表は BYTEA でファイル本体を保存する")
    void fileTableStoresBytes() throws IOException {
        String sql = load("/db/migration/V8__monthly_tax_reports.sql");
        assertThat(sql)
                .contains("CREATE TABLE IF NOT EXISTS monthly_tax_report_files")
                .contains("content BYTEA NOT NULL")
                .contains("file_type VARCHAR(20) NOT NULL")
                .contains("file_name VARCHAR(200) NOT NULL");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV8のテーブルがミラーされている")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("CREATE TABLE IF NOT EXISTS monthly_tax_reports")
                .contains("UNIQUE (year_month, version)")
                .contains("CREATE TABLE IF NOT EXISTS monthly_tax_report_files")
                .contains("content BYTEA NOT NULL");
    }

    @Test
    @DisplayName("V8は冪等DDLのみ（IF NOT EXISTS / 破壊的操作なし）")
    void idempotentDdl() throws IOException {
        String sql = load("/db/migration/V8__monthly_tax_reports.sql");
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("V9: slips.created_at を無DEFAULT追加→近似バックフィル→DEFAULT設定の3段で導入する")
    void v9SlipsCreatedAt() throws IOException {
        String sql = load("/db/migration/V9__slips_created_at.sql");
        // 1) 無DEFAULTで追加（DEFAULT付きだと既存行が移行時刻で埋まりバックフィル不能になる）
        assertThat(sql).contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;");
        // 2) 既存行はライフサイクル時刻→取引日で近似バックフィル
        assertThat(sql).contains(
                "SET created_at = COALESCE(printed_at, ledger_confirmed_at, cancelled_at, transaction_date)");
        assertThat(sql).contains("WHERE created_at IS NULL");
        // 3) 以降の新規行はDB既定で作成時刻が入る
        assertThat(sql).contains("ALTER TABLE slips ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;");
        // 冪等・非破壊
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV9の slips.created_at がミラーされている")
    void schemaSqlMirrorsSlipsCreatedAt() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS created_at TIMESTAMP;");
        assertThat(schema).contains(
                "SET created_at = COALESCE(printed_at, ledger_confirmed_at, cancelled_at, transaction_date)");
        assertThat(schema).contains("ALTER TABLE slips ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP;");
    }
}
