package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V15マイグレーション（category 埋め戻しの取りこぼし救済）の構造ガード
 *
 * <p>本番データでのリハーサルで判明した V12 の穴を塞ぐ。V12 の 2 段目は
 * {@code si.product_id IS NULL} を条件にしていたため、「product_id は入っているが
 * その ID の商品はもう存在しない」履歴行（品目マスタ作り直しの名残）を取りこぼした。
 * 74,288 明細のうち 43,438 行が NULL のまま残り、うち 36,996 行は品名一致で解決できた。
 *
 * <p>V12 以前は集計が品名で活マスタに join していたためこれらの行は正しく集計されていた。
 * 放置すると V12 が「改名で履歴が消えるバグ」を直す代わりに「未分類が激増する退行」を
 * 生むことになる。
 */
@DisplayName("V15マイグレーション: category 埋め戻しの取りこぼし救済")
class V15MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v15() throws IOException {
        return load("/db/migration/V15__slip_item_category_backfill_rescue.sql");
    }

    /** 実行される SQL だけを見る（説明コメントは V12 の穴を引用するので誤検知の元になる） */
    private String v15Statements() throws IOException {
        return v15().lines()
                .filter(line -> !line.stripLeading().startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    @Test
    @DisplayName("V15: 失効 product_id を無視して品名一致で解決する")
    void rescueByProductNameIgnoringStaleProductId() throws IOException {
        assertThat(v15())
                .contains("UPDATE slip_items si")
                .contains("si.product_name = p.name");
        // V12 の取りこぼしの原因そのもの。この条件が復活したら救済は無意味になる
        assertThat(v15Statements())
                .as("失効 product_id の行こそ救済対象なので product_id IS NULL で絞ってはいけない")
                .doesNotContain("si.product_id IS NULL");
    }

    @Test
    @DisplayName("V15: 埋め戻し済みの行は上書きしない（冪等）")
    void doesNotOverwriteExistingSnapshots() throws IOException {
        String sql = v15Statements();
        assertThat(countOf(sql, "UPDATE slip_items si"))
                .as("すべての UPDATE が category IS NULL で守られていること")
                .isEqualTo(countOf(sql, "si.category IS NULL"));
        // カテゴリ未設定の品目で NULL を NULL に上書きしても無意味なので除外する
        assertThat(sql).contains("p.category IS NOT NULL");
    }

    @Test
    @DisplayName("V15: 破壊的操作を含まない")
    void isNonDestructive() throws IOException {
        String sql = v15Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("V15: 既存のマイグレーション（V1〜V14）には手を入れない")
    void doesNotTouchEarlierMigrations() throws IOException {
        // V12 は従来どおり存在し、その内容は書き換えられていない
        // （適用済み環境の checksum を壊さないため、V12 は修正せず V15 で追補する）
        assertThat(load("/db/migration/V12__slip_item_category_snapshot.sql"))
                .contains("ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50)")
                .contains("si.product_id IS NULL");
        assertThat(v15Statements()).doesNotContain("ALTER TABLE");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV15がミラーされている")
    void schemaSqlMirror() throws IOException {
        assertThat(load("/schema.sql"))
                .contains("V15: slip_items.category 埋め戻しの取りこぼし救済");
    }

    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
            count++;
        }
        return count;
    }
}
