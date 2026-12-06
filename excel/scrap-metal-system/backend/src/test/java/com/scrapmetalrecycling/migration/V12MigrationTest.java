package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V12マイグレーション（品目カテゴリのスナップショット化 + 品目の作成日）の構造ガード
 *
 * <ul>
 *   <li>slip_items.category — 取引時点のカテゴリ。集計はここを読むので、
 *       後から品目を改名しても過去実績がレポートから消えない</li>
 *   <li>埋め戻しは <strong>category IS NULL の行だけ</strong>を対象にする（冪等・上書きしない）</li>
 *   <li>products.created_at — 既定値は新規行にのみ効かせ、既存行は NULL のまま
 *       （PostgreSQL 11+ の ADD COLUMN ... DEFAULT は既存行も埋めてしまうため、
 *        列追加と既定値設定を分ける）</li>
 *   <li>V11 以前のファイルには一切触れない</li>
 * </ul>
 */
@DisplayName("V12マイグレーション: 明細カテゴリのスナップショット化（F4追補）")
class V12MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v12() throws IOException {
        return load("/db/migration/V12__slip_item_category_snapshot.sql");
    }

    @Test
    @DisplayName("V12: slip_items に category 列と索引を追加する")
    void slipItemCategoryColumn() throws IOException {
        String sql = v12();
        assertThat(sql)
                .contains("ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50)")
                .contains("ON slip_items(category)");
    }

    @Test
    @DisplayName("V12: 既存行は products から埋め戻す（product_id 優先 → 名前一致）")
    void backfillFromProducts() throws IOException {
        String sql = v12();
        assertThat(sql).contains("UPDATE slip_items si");
        // 曖昧さの無い product_id を先に使う（改名済みでもIDが残っていれば正しく拾える）
        assertThat(sql).contains("si.product_id = p.id");
        // product_id が無い旧データだけを名前一致に落とす
        assertThat(sql).contains("si.product_id IS NULL");
        assertThat(sql).contains("si.product_name = p.name");
    }

    @Test
    @DisplayName("V12: 埋め戻しは NULL の行だけを対象にする（再実行しても上書きしない）")
    void backfillIsIdempotent() throws IOException {
        String sql = v12();
        // 2本の UPDATE がどちらも category IS NULL で守られている
        assertThat(countOf(sql, "UPDATE slip_items si"))
                .isEqualTo(countOf(sql, "si.category IS NULL"));
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql.toUpperCase()).doesNotContain("TRUNCATE");
    }

    @Test
    @DisplayName("V12: products.created_at は列追加と既定値設定を分ける（既存行を NOW() で埋めない）")
    void productCreatedAtLeavesLegacyRowsNull() throws IOException {
        String sql = v12();
        assertThat(sql)
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS created_at TIMESTAMP")
                .contains("ALTER TABLE products ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP");
        // PostgreSQL 11+ では ADD COLUMN ... DEFAULT が既存行にも既定値を書き込むため、
        // 「V12以前からある品目の作成日は今日」という嘘になる形は禁止
        assertThat(sql).doesNotContain(
                "ADD COLUMN IF NOT EXISTS created_at TIMESTAMP DEFAULT");
    }

    @Test
    @DisplayName("V12: 既存のマイグレーション（V1〜V11）には手を入れない")
    void doesNotTouchEarlierMigrations() throws IOException {
        // V11 の内容が V12 に混ざっていない = 既存版の書き換えではなく純粋な追加
        String sql = v12();
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS expense_accounts");
        assertThat(sql).doesNotContain("CREATE TABLE IF NOT EXISTS customer_merges");
        // V11 のファイル自体も従来どおり存在する
        assertThat(load("/db/migration/V11__master_data_governance.sql"))
                .contains("CREATE TABLE IF NOT EXISTS expense_accounts");
    }

    @Test
    @DisplayName("schema.sql（新規インストール用）にV12がミラーされている")
    void schemaSqlMirror() throws IOException {
        assertThat(load("/schema.sql"))
                .contains("ALTER TABLE slip_items ADD COLUMN IF NOT EXISTS category VARCHAR(50)")
                .contains("ON slip_items(category)")
                .contains("ALTER TABLE products ADD COLUMN IF NOT EXISTS created_at TIMESTAMP")
                .contains("ALTER TABLE products ALTER COLUMN created_at SET DEFAULT CURRENT_TIMESTAMP");
    }

    private static int countOf(String haystack, String needle) {
        int count = 0;
        for (int i = haystack.indexOf(needle); i >= 0; i = haystack.indexOf(needle, i + 1)) {
            count++;
        }
        return count;
    }
}
