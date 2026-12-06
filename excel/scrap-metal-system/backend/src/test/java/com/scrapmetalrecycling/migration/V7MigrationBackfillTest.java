package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Fix3: V7マイグレーションの旧 payment_type バックフィルガード
 *
 * 移行前の TRANSFER（振込）伝票が ADD COLUMN の既定値 'CASH' のまま
 * 確定しないよう、V7 に slips のバックフィル UPDATE が
 * ADD COLUMN の後に存在することを検査する。
 * （cash_ledger_entries は過去の日次締めが照合済みのため対象外、
 *   schema.sql は新規インストール用で行が存在しないため対象外）
 */
@DisplayName("V7マイグレーション: payment_type バックフィルガード")
class V7MigrationBackfillTest {

    private static final String V7_PATH = "/db/migration/V7__payment_method_and_payables.sql";

    private String loadV7() throws IOException {
        try (InputStream in = getClass().getResourceAsStream(V7_PATH)) {
            assertThat(in).as("V7マイグレーションファイルが存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    @Test
    @DisplayName("slips: payment_type='TRANSFER' の旧伝票を payment_method='TRANSFER' にバックフィルする")
    void testBackfillStatementExists() throws IOException {
        String sql = loadV7();

        assertThat(sql)
                .contains("UPDATE slips SET payment_method = 'TRANSFER'")
                .contains("payment_type = 'TRANSFER'")
                .contains("payment_method = 'CASH'");
    }

    @Test
    @DisplayName("バックフィルは ADD COLUMN payment_method の後に置かれている")
    void testBackfillPlacedAfterAddColumn() throws IOException {
        String sql = loadV7();

        int addColumnIdx = sql.indexOf(
                "ALTER TABLE slips ADD COLUMN IF NOT EXISTS payment_method");
        int backfillIdx = sql.indexOf("UPDATE slips SET payment_method = 'TRANSFER'");

        assertThat(addColumnIdx).as("ADD COLUMN が存在すること").isGreaterThanOrEqualTo(0);
        assertThat(backfillIdx).as("バックフィル UPDATE が存在すること").isGreaterThanOrEqualTo(0);
        assertThat(backfillIdx)
                .as("バックフィルは ADD COLUMN の後（列が存在してから）に実行される")
                .isGreaterThan(addColumnIdx);
    }

    @Test
    @DisplayName("cash_ledger_entries はバックフィルしない（確定済み日次締めの保全）")
    void testLedgerEntriesNotBackfilled() throws IOException {
        String sql = loadV7();

        assertThat(sql).doesNotContain("UPDATE cash_ledger_entries");
    }
}
