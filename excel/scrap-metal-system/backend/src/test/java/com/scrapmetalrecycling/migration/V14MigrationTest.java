package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V14マイグレーション（同期ハザードの実効化 / F5 追補）の構造ガード
 *
 * <ul>
 *   <li>push 時点の欠番検出の記録先（vba_sync_logs の2列）</li>
 *   <li>通知の重複抑止（sync_health_snapshots の2列）</li>
 *   <li>VBA 読み取り経路のハートビート（単一行テーブル）</li>
 *   <li>すべて冪等DDL・純粋な追加（既存データに触れない）</li>
 *   <li>V13 以前のファイルには一切触れない</li>
 *   <li>schema.sql（新規インストール用）にミラーされている</li>
 * </ul>
 */
@DisplayName("V14マイグレーション: 同期ハザードの実効化（F5追補）")
class V14MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v14() throws IOException {
        return load("/db/migration/V14__sync_hazard_hardening.sql");
    }

    @Test
    @DisplayName("V14: push時点の欠番検出の記録先を vba_sync_logs に冪等に足す")
    void addsPushGapColumns() throws IOException {
        String sql = v14();
        assertThat(sql).contains("ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_count INT");
        assertThat(sql).contains("ALTER TABLE vba_sync_logs ADD COLUMN IF NOT EXISTS gap_detected_numbers TEXT");
    }

    @Test
    @DisplayName("V14: 件数と番号を別列にする（番号が打ち切られても件数は実数のまま）")
    void countAndNumbersAreSeparateColumns() throws IOException {
        String sql = v14();
        // sync_health_snapshots.gap_count / gap_numbers と同じ方針であること
        assertThat(sql).contains("gap_detected_count INT");
        assertThat(sql).contains("gap_detected_numbers TEXT");
        // NULL の意味（評価していない ≠ 0件）がコメントで残っていること
        assertThat(sql).contains("NULL=評価していない");
    }

    @Test
    @DisplayName("V14: 通知の重複抑止の列を sync_health_snapshots に冪等に足す")
    void addsNotificationDedupeColumns() throws IOException {
        String sql = v14();
        assertThat(sql).contains(
                "ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_at TIMESTAMP");
        assertThat(sql).contains(
                "ALTER TABLE sync_health_snapshots ADD COLUMN IF NOT EXISTS notified_status VARCHAR(20)");
    }

    @Test
    @DisplayName("V14: ハートビートは単一行テーブル（ポーリング経路なので行を追記しない）")
    void heartbeatIsASingleRowTable() throws IOException {
        String sql = v14();
        assertThat(sql).contains("CREATE TABLE IF NOT EXISTS vba_channel_heartbeat");
        assertThat(sql).contains("id INT PRIMARY KEY");
        assertThat(sql).contains("last_seen_at TIMESTAMP NOT NULL");
        // 単一行の強制。ここが緩むと「追記される表」に化けて掃除が要るようになる
        assertThat(sql).contains("CONSTRAINT ck_vba_channel_heartbeat_single_row CHECK (id = 1)");
    }

    @Test
    @DisplayName("V14: 索引を1本も足さない（単一行 + business_date の UNIQUE で足りる）")
    void addsNoIndexes() throws IOException {
        String sql = v14();
        assertThat(sql).as("不要な索引は VBA 同期の INSERT を毎回遅くするだけ")
                .doesNotContain("CREATE INDEX");
    }

    @Test
    @DisplayName("V14: 破壊的DDLを含まない（既存データに触れない純粋な追加）")
    void isPurelyAdditive() throws IOException {
        String sql = v14();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("UPDATE slips");
        assertThat(sql).doesNotContain("UPDATE vba_sync_logs");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("V14: 既存のマイグレーション（V1〜V13）には手を入れない")
    void doesNotTouchEarlierMigrations() throws IOException {
        String sql = v14();
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS vba_sync_logs");
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS sync_health_snapshots");
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS slip_no_reservations");
        // V13・V4 のファイル自体は従来どおり存在する
        assertThat(load("/db/migration/V13__sync_health_snapshots.sql"))
                .contains("CREATE TABLE IF NOT EXISTS sync_health_snapshots");
        assertThat(load("/db/migration/V4__vba_sync_log.sql"))
                .contains("CREATE TABLE IF NOT EXISTS vba_sync_logs");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV14がミラーされている")
    void schemaSqlMirror() throws IOException {
        assertThat(load("/schema.sql"))
                .contains("gap_detected_count INT")
                .contains("gap_detected_numbers TEXT")
                .contains("notified_at TIMESTAMP")
                .contains("notified_status VARCHAR(20)")
                .contains("CREATE TABLE IF NOT EXISTS vba_channel_heartbeat")
                .contains("CONSTRAINT ck_vba_channel_heartbeat_single_row CHECK (id = 1)");
    }

    @Test
    @DisplayName("スナップショットの UPSERT は notified_* を上書きしない（夜間ジョブが通知履歴を消さない）")
    void upsertMustNotClobberNotificationHistory() throws IOException {
        // マイグレーションではなく Mapper 側の口径だが、V14 の列を足した意味そのものなのでここで守る。
        // 再検査のたびに通知履歴が消えると、営業時間ポーリングが同じ欠番で 20 分おきに鳴り続ける。
        String mapper = new String(java.nio.file.Files.readAllBytes(java.nio.file.Path.of(
                "src/main/java/com/scrapmetalrecycling/mapper/SyncHealthSnapshotMapper.java")),
                StandardCharsets.UTF_8);
        int upsertEnd = mapper.indexOf("int upsert(");
        assertThat(upsertEnd).as("upsert が存在すること").isGreaterThan(0);
        String upsertSql = mapper.substring(0, upsertEnd);
        assertThat(upsertSql)
                .as("UPSERT の SET 句に notified_at を入れない")
                .doesNotContain("notified_at = EXCLUDED");
        assertThat(upsertSql)
                .as("UPSERT の SET 句に notified_status を入れない")
                .doesNotContain("notified_status = EXCLUDED");
    }
}
