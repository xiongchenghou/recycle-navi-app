package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V13マイグレーション（同期健全性スナップショット / F5）の構造ガード
 *
 * <ul>
 *   <li>1営業日1行 — business_date に UNIQUE。再検査は UPSERT で上書きする</li>
 *   <li>すべて冪等DDL（既存環境で再実行しても壊れない）</li>
 *   <li>V12 以前のファイルには一切触れない</li>
 *   <li>schema.sql（新規インストール用）にミラーされている</li>
 * </ul>
 */
@DisplayName("V13マイグレーション: 同期健全性スナップショット（F5）")
class V13MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v13() throws IOException {
        return load("/db/migration/V13__sync_health_snapshots.sql");
    }

    @Test
    @DisplayName("V13: sync_health_snapshots を冪等に作る")
    void createsTableIdempotently() throws IOException {
        String sql = v13();
        assertThat(sql).contains("CREATE TABLE IF NOT EXISTS sync_health_snapshots");
        assertThat(sql).contains("id BIGSERIAL PRIMARY KEY");
        assertThat(sql).contains("business_date DATE NOT NULL");
    }

    @Test
    @DisplayName("V13: 1営業日1行（business_date が UNIQUE）— 再生成で行が増えない前提")
    void oneRowPerBusinessDate() throws IOException {
        assertThat(v13())
                .contains("CONSTRAINT uk_sync_health_business_date UNIQUE (business_date)");
    }

    @Test
    @DisplayName("V13: 契約どおりの列が揃っている")
    void hasAllContractColumns() throws IOException {
        String sql = v13();
        for (String column : new String[]{
                "generated_at TIMESTAMP",
                "slip_no_min INT",
                "slip_no_max INT",
                "scan_from INT",
                "scan_to INT",
                "scan_skipped BOOLEAN",
                "gap_count INT",
                "gap_numbers TEXT",
                "vba_synced_count INT",
                "web_created_count INT",
                "vba_error_count INT",
                "last_vba_sync_at TIMESTAMP",
                "stale_minutes INT",
                "sync_lag_minutes INT",
                "status VARCHAR(20)",
                "notes TEXT",
                "created_at TIMESTAMP"}) {
            assertThat(sql).as("列: " + column).contains(column);
        }
    }

    @Test
    @DisplayName("V13: 実クエリが使う索引だけを冪等に作る（重複索引を増やさない）")
    void indexesAreIdempotentAndNotRedundant() throws IOException {
        String sql = v13();
        // 「status='ERROR' かつ created_at が当日」で引くので複合。V4 の created_at 単独では足りない。
        assertThat(sql).contains("CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_status_created_at");
        assertThat(sql).contains("ON vba_sync_logs(status, created_at)");

        // slips.slip_no は V1 に UNIQUE 制約 + idx_slip_no が既にある。
        // 3本目の同一B-treeは欠番検査を速くせず、VBA同期の INSERT を毎回遅くするだけ。
        assertThat(sql).as("slips(slip_no) の3本目の索引を作らないこと")
                .doesNotContain("ON slips(slip_no)");
        // business_date は UNIQUE 制約が索引を作るため専用索引は重複
        assertThat(sql).as("UNIQUE 制約と重複する索引を作らないこと")
                .doesNotContain("idx_synchealth_date");
        // status で絞る問い合わせはもう無い（未解決ALERT日数はライブ再計算）
        assertThat(sql).as("使われない status 索引を作らないこと")
                .doesNotContain("idx_synchealth_status");
    }

    @Test
    @DisplayName("V1 が既に slips.slip_no に UNIQUE と索引を持つ（V13 の3本目が不要である根拠）")
    void v1AlreadyIndexesSlipNo() throws IOException {
        String v1 = load("/db/migration/V1__baseline.sql");
        assertThat(v1).contains("slip_no INT NOT NULL UNIQUE");
        assertThat(v1).contains("CREATE INDEX IF NOT EXISTS idx_slip_no ON slips(slip_no)");
    }

    @Test
    @DisplayName("V13: 破壊的DDLを含まない（既存データに触れない純粋な追加）")
    void isPurelyAdditive() throws IOException {
        String sql = v13();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("UPDATE slips");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("V13: 既存のマイグレーション（V1〜V12）には手を入れない")
    void doesNotTouchEarlierMigrations() throws IOException {
        String sql = v13();
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS slip_no_reservations");
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS vba_sync_logs");
        assertThat(sql).doesNotContain("ALTER TABLE slip_items");
        // V12・V5・V4 のファイル自体は従来どおり存在する
        assertThat(load("/db/migration/V12__slip_item_category_snapshot.sql"))
                .contains("ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50)");
        assertThat(load("/db/migration/V5__chain_fixes.sql"))
                .contains("CREATE TABLE IF NOT EXISTS slip_no_reservations");
        assertThat(load("/db/migration/V4__vba_sync_log.sql"))
                .contains("CREATE TABLE IF NOT EXISTS vba_sync_logs");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV13がミラーされている")
    void schemaSqlMirror() throws IOException {
        assertThat(load("/schema.sql"))
                .contains("CREATE TABLE IF NOT EXISTS sync_health_snapshots")
                .contains("CONSTRAINT uk_sync_health_business_date UNIQUE (business_date)")
                .contains("scan_from INT")
                .contains("scan_to INT")
                .contains("sync_lag_minutes INT")
                .contains("CREATE INDEX IF NOT EXISTS idx_vba_sync_logs_status_created_at")
                // V1 由来の idx_slip_no はそのまま。F5 が3本目を足していないこと
                .doesNotContain("idx_slips_slip_no")
                .doesNotContain("idx_synchealth_status");
    }
}
