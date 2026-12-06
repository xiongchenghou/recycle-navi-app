package com.scrapmetalrecycling.migration;

import com.scrapmetalrecycling.entity.CashAuditLog;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V22マイグレーション（入金・費用の削除監査）の構造ガード。
 *
 * <p>入金/費用の削除は物理削除で確認も記録も無く、「締め後変更」検査は現存行しか
 * 見ないため、削除だけが構造的に検査をすり抜けていた（L12）。消えた金額・日付・
 * 操作者はシステムのどこにも残らなかった — 監査表を足し、削除前スナップショットを
 * 書いてから消す。</p>
 */
@DisplayName("V22マイグレーション: 入金・費用の削除監査")
class V22MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v22() throws IOException {
        return load("/db/migration/V22__cash_audit_log.sql");
    }

    private String v22Statements() throws IOException {
        return v22().lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty() && !l.startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    @Test
    @DisplayName("cash_audit_log 表を作る（entity_type/entity_id/action/金額/日付/操作者）")
    void createsAuditTable() throws IOException {
        String sql = v22Statements();
        assertThat(sql).contains("CREATE TABLE IF NOT EXISTS cash_audit_log");
        for (String col : new String[]{
                "entity_type", "entity_id", "action", "entry_date",
                "amount", "detail", "operator_name", "created_at"}) {
            assertThat(sql).as("列があること: " + col).contains(col);
        }
        assertThat(sql)
                .as("『締めの後に何が消されたか』を日付で引く索引")
                .contains("idx_cash_audit_entry_date");
    }

    @Test
    @DisplayName("既存テーブルには一切触れない（純粋な追加のみ）")
    void isPurelyAdditive() throws IOException {
        String sql = v22Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("ALTER TABLE CASH_DEPOSITS");
        assertThat(sql).doesNotContain("ALTER TABLE CASH_EXPENSES");
    }

    @Test
    @DisplayName("schema.sql ミラー（新規インストール経路にも同じ表がある）")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V22");
        assertThat(schema).contains("CREATE TABLE IF NOT EXISTS cash_audit_log");
    }

    @Test
    @DisplayName("CashAuditLog 実体が V22 の列と一致する")
    void entityMatchesColumns() throws NoSuchFieldException {
        for (String field : new String[]{
                "entityType", "entityId", "action", "entryDate",
                "amount", "detail", "operatorName", "createdAt"}) {
            assertThat(CashAuditLog.class.getDeclaredField(field)).isNotNull();
        }
    }
}
