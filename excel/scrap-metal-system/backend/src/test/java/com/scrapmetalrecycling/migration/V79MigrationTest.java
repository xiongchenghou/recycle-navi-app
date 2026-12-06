package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V79: 履歴退避の基線（archived_*）。
 *
 * <p>2026-09-01 の退避で {@code UPDATE customers SET total_transactions = 0 ...} を撃ち、
 * 9,076 人の老客が「初回」に化けた。この移行は退避分の基線を 5 列持たせ、
 * {@code recompute_customer_archived_baseline()} が退避スキーマから<b>絶対値</b>で書く。</p>
 *
 * <p>ここは DB に繋がず SQL 原文を固定する（V47 と同じ流儀）。実際に走らせるのは
 * {@code ArchivedBaselineIntegrationTest}（Testcontainers）。</p>
 */
@DisplayName("V79: 顧客に履歴退避の基線を持たせる（archived_* + 再計算関数）")
class V79MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V79__customer_archived_baseline.sql");
    }

    /** コメント行（-- 以降）を落とした、実行される SQL だけ。存在判定はこちらで取る */
    private String executableSql() {
        return Arrays.stream(migration().split("\n"))
                .filter(l -> !l.trim().startsWith("--"))
                .collect(Collectors.joining("\n"));
    }

    @Test
    @DisplayName("基線 5 列を IF NOT EXISTS で足す。数値は NOT NULL DEFAULT 0（NULL だと seq が丸ごと落ちる）")
    void fiveBaselineColumnsWithSafeDefaults() {
        String sql = migration();
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS archived_transactions\\s+INT\\s+NOT NULL DEFAULT 0");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS archived_amount\\s+DECIMAL\\(14,0\\)\\s+NOT NULL DEFAULT 0");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS archived_net_weight\\s+DECIMAL\\(12,2\\)\\s+NOT NULL DEFAULT 0");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS archived_first_transaction_at\\s+TIMESTAMP\\s*,");
        assertThat(sql).containsPattern("ADD COLUMN IF NOT EXISTS archived_last_transaction_at\\s+TIMESTAMP\\s*;");
    }

    @Test
    @DisplayName("🔴 時刻列は TIMESTAMP（TIMESTAMPTZ にすると実体 LocalDateTime が読めず全 API が 500 — V51 の再来）")
    void timestampColumnsAreNotTimestamptz() {
        assertThat(executableSql()).doesNotContain("TIMESTAMPTZ");
    }

    @Test
    @DisplayName("再計算は関数として定義する（V79 / reset-for-golive.sh / 顧客統合が同じ物を呼ぶ）")
    void baselineIsComputedByOneFunction() {
        String sql = executableSql();
        assertThat(sql).contains("CREATE OR REPLACE FUNCTION recompute_customer_archived_baseline() RETURNS INT");
        assertThat(sql).as("移行自身が一度呼ぶ").contains("SELECT recompute_customer_archived_baseline();");
    }

    @Test
    @DisplayName("退避スキーマは名前の規約で探し、存在確認は to_regclass — スキーマ名を直書きしない")
    void archiveSchemasAreDiscoveredNotHardcoded() {
        String sql = executableSql();
        assertThat(sql).contains("'^archive_[0-9]{8}$'");
        assertThat(sql).contains("to_regclass(format('%I.slips', s.nspname))");
        assertThat(sql).as("次の退避（archive_2027XXXX）も同じ関数で拾えること").doesNotContain("archive_20260901");
    }

    @Test
    @DisplayName("🔴 基線は絶対値で SET する（+= は再実行で二重計上になる）")
    void baselineIsAssignedNotAccumulated() {
        String sql = executableSql();
        assertThat(sql).contains("archived_transactions         = COALESCE(t.cnt, 0)");
        assertThat(sql).doesNotContain("archived_transactions = archived_transactions +");
        assertThat(sql).doesNotContain("archived_transactions = c.archived_transactions +");
        assertThat(sql).as("変更が無い行を書かない（更新行数 = 実際に直った件数）").contains("IS DISTINCT FROM");
    }

    @Test
    @DisplayName("口径は成立伝票（VOID と下書きを数えない）— syncAllTransactionStats と同じ")
    void baselineCountsSettledSlipsOnly() {
        String sql = executableSql();
        // format() の中なので引用符は二重
        assertThat(sql).contains("WHERE customer_id IS NOT NULL AND COALESCE(status,''SAVED'') NOT IN (''VOID'',''SAVED'')");
    }

    @Test
    @DisplayName("退避側の customer_id は統合で付け替えられない — merged_into_customer_id を辿って統合先へ帰属させる")
    void mergedCustomersResolveToTheirTarget() {
        String sql = executableSql();
        assertThat(sql).contains("WITH RECURSIVE chain(src, dst, depth)");
        assertThat(sql).contains("COALESCE(merged_into_customer_id, id)");
        assertThat(sql).as("環の保険").contains("ch.depth < 10");
    }

    @Test
    @DisplayName("退避スキーマが無ければ 0 を返して通す（開発環境）／無いのに基線を持つ顧客が居れば止まる（退避データ消失の保険）")
    void missingArchiveIsNormalUnlessBaselineExists() {
        String sql = executableSql();
        assertThat(sql).contains("RAISE NOTICE 'archived baseline: archive スキーマが無い");
        assertThat(sql).contains("IF EXISTS (SELECT 1 FROM customers WHERE archived_transactions > 0) THEN");
        assertThat(sql).contains("RAISE EXCEPTION 'archived baseline: archive スキーマが 1 つも無いのに基線を持つ顧客が居る");
    }

    @Test
    @DisplayName("誰にも算入しなかった成立伝票の件数を NOTICE に残す（黙って捨てない）")
    void unattributedSlipsAreReportedNotDropped() {
        assertThat(executableSql()).contains("customer_id NULL % 件は算入せず");
    }

    @Test
    @DisplayName("total_* を「public の集計 + 基線」へ抬げる 2 文（内部結合が届かない顧客も 2 文目が拾う）")
    void totalsAreRebasedOnTheBaseline() {
        String sql = executableSql();
        assertThat(sql).contains("total_transactions  = c.archived_transactions + COALESCE(s.cnt, 0)");
        assertThat(sql).contains("last_transaction_at = GREATEST(s.last_tx, c.archived_last_transaction_at)");
        assertThat(sql).contains("total_transactions  = c.archived_transactions,");
        assertThat(sql).contains("WHERE NOT EXISTS (SELECT 1 FROM slips s");
        assertThat(sql).as("updated_at は系側の埋め戻しで汚さない（V47 と同じ）").doesNotContain("updated_at");
    }

    @Test
    @DisplayName("schema.sql も現在の形を写している（5 列とも）")
    void schemaMirrorFollows() {
        String schema = load("/schema.sql");
        assertThat(schema)
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_transactions INT NOT NULL DEFAULT 0;")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_amount DECIMAL(14,0) NOT NULL DEFAULT 0;")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_net_weight DECIMAL(12,2) NOT NULL DEFAULT 0;")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_first_transaction_at TIMESTAMP;")
                .contains("ALTER TABLE customers ADD COLUMN IF NOT EXISTS archived_last_transaction_at TIMESTAMP;");
    }

    @Test
    @DisplayName("schema.sql の末尾は V60 の逐字ミラーのまま")
    void schemaMirrorStaysBeforeTheV60Tail() {
        String schema = load("/schema.sql");
        int inserted = schema.indexOf("archived_transactions INT NOT NULL DEFAULT 0");
        int v60Tail = schema.indexOf("-- V60: THREE-ACCOUNT CASH CLOSING");
        assertThat(inserted).as("V79 のミラーが schema.sql に在ること").isGreaterThan(0);
        assertThat(inserted)
                .as("末尾へ append すると V60CashClosingSqlContractTest が落ちる")
                .isLessThan(v60Tail);
    }
}
