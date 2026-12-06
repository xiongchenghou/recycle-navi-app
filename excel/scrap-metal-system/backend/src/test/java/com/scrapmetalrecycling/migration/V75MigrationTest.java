package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V75: 証件番号を顧客マスタへ（大王裁定 2026-09-03「写进主档且画面直接显示全号」）。
 *
 * <p>V74 は番号を {@code customer_id_documents.doc_no} にだけ持ち、API は必ず伏せて返していた。
 * 大王の要求は「主档に持ち、画面には全号を出す」なので、<b>用途の違う 2 つの列</b>になる:</p>
 * <ul>
 *   <li>{@code customers.id_document_no} … <b>全号のまま画面へ出す</b>（この移行で足す）</li>
 *   <li>{@code customer_id_documents.doc_no} … 写し 1 枚ごとの読み取り結果。
 *       状態・一覧の応答では今までどおり伏せ字（変更しない）</li>
 * </ul>
 */
@DisplayName("V75: 証明書番号を顧客マスタへ（全号表示・大王裁定）")
class V75MigrationTest {

    private String load(String path) {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as(path + " が存在すること").isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new RuntimeException(e);
        }
    }

    private String migration() {
        return load("/db/migration/V75__customer_id_document_no.sql");
    }

    @Test
    @DisplayName("customers に id_document_no VARCHAR(40) を足す（operator_profiles と同じ列名・同じ幅）")
    void customersGainTheDocumentNumber() {
        assertThat(migration())
                .containsPattern("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_no\\s+VARCHAR\\(40\\)");
    }

    @Test
    @DisplayName("なぜ全号なのかを列コメントに残す（後から「伏せ忘れ」と誤読されないように）")
    void theOwnerDecisionIsRecordedInTheColumnComment() {
        String sql = migration();
        assertThat(sql).contains("COMMENT ON COLUMN customers.id_document_no");
        assertThat(sql)
                .as("日付つきの裁定として書く。書いていないと次の人が『伏せ字にし忘れ』と見て直してしまう")
                .contains("2026-09-03");
    }

    @Test
    @DisplayName("写し側の doc_no には触れない（あちらは今までどおり伏せて返す）")
    void theDocumentSideNumberIsUntouched() {
        assertThat(migration())
                .doesNotContain("ALTER TABLE customer_id_documents")
                .doesNotContain("DROP COLUMN");
    }

    @Test
    @DisplayName("列を1本足すだけ — 表も索引も作らない")
    void itOnlyAddsOneColumn() {
        String sql = migration();
        assertThat(sql).doesNotContain("CREATE TABLE");
        assertThat(sql).doesNotContain("CREATE INDEX");
    }

    @Test
    @DisplayName("schema.sql も V75 を写し、末尾は V60 の逐字ミラーのまま")
    void schemaMirrorContainsV75BeforeTheV60Tail() {
        String schema = load("/schema.sql");
        int inserted = schema.indexOf("ALTER TABLE customers ADD COLUMN IF NOT EXISTS id_document_no");
        int v60Tail = schema.indexOf("-- V60: THREE-ACCOUNT CASH CLOSING");
        assertThat(inserted).as("V75 のミラーが schema.sql に在ること").isGreaterThan(0);
        assertThat(inserted)
                .as("末尾へ append すると V60CashClosingSqlContractTest が落ちる")
                .isLessThan(v60Tail);
    }
}
