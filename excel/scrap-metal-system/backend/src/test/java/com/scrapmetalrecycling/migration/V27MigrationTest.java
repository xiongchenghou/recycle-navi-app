package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V27マイグレーション（売り先の索引）の構造ガード。
 *
 * <p>このマイグレーションの要点は「何をするか」より<b>「何をしないか」</b>にある。
 * 買い手名義なのに仕入として記録された伝票が 265 枚（¥5.55億）あるが、業主の判断は
 * 「歴史データは書き換えない。読む側が買い手判定で拾う」。DDL に UPDATE が紛れ込めば
 * その約束が黙って破られるので、機械で止める。</p>
 */
@DisplayName("V27マイグレーション: 売り先の部分索引（書き換えを一切しない）")
class V27MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v27() throws IOException {
        return load("/db/migration/V27__customer_sales_partner_index.sql");
    }

    @Test
    @DisplayName("売り先の部分索引を冪等に作る")
    void createsPartialIndexIdempotently() throws IOException {
        String sql = v27();
        assertThat(sql).contains("CREATE INDEX IF NOT EXISTS idx_customers_sales_partner_recent");
        assertThat(sql).contains("ON customers");
        // 部分索引: 数十件だけを対象にする（9000件の seq scan を避ける）
        assertThat(sql).contains("WHERE is_sales_partner = TRUE");
        // 統合済みは候補にも一覧にも出さない
        assertThat(sql).contains("merged_into_customer_id IS NULL");
        // 並びは「最近取引した順」— クイック選択の既定順と一致させる
        assertThat(sql).contains("last_transaction_at DESC NULLS LAST");
    }

    /** コメント行（-- 以降）を落とした実行される SQL だけを返す */
    private String executableSql(String raw) {
        return raw.lines()
                .map(l -> {
                    int i = l.indexOf("--");
                    return i >= 0 ? l.substring(0, i) : l;
                })
                .reduce("", (a, b) -> a + "\n" + b)
                .toUpperCase(Locale.ROOT);
    }

    @Test
    @DisplayName("行を1件も書き換えない — UPDATE / DELETE / INSERT を含まない")
    void touchesNoRows() throws IOException {
        // 注釈で UPDATE の語に言及するのは構わない。見るのは実行される SQL だけ。
        String sql = executableSql(v27());
        assertThat(sql)
                .as("歴史データを書き換えないのが F8 の赤線。DDL に UPDATE を入れてはならない")
                .doesNotContain("UPDATE ");
        assertThat(sql).doesNotContain("DELETE ");
        assertThat(sql).doesNotContain("INSERT ");
        // 列の追加・削除も無い（索引だけ）
        assertThat(sql).doesNotContain("ADD COLUMN");
        assertThat(sql).doesNotContain("DROP COLUMN");
    }

    @Test
    @DisplayName("schema.sql（新規構築用）にも同じ索引がある")
    void schemaMirrorsMigration() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("idx_customers_sales_partner_recent");
        assertThat(schema).contains("WHERE is_sales_partner = TRUE AND merged_into_customer_id IS NULL");
    }
}
