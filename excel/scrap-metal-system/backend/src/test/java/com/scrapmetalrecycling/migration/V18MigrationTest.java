package com.scrapmetalrecycling.migration;

import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V18マイグレーション（伝票の下書き）の構造ガード。
 *
 * <p>この設計の肝は「slips に触れないこと」である。下書きを slips に
 * status='DRAFT' として混ぜる案は、集計・税理士報告・欠番監視・顧客カルテ・
 * 在庫・売掛金という全参照者に除外条件を覚えさせる契約になり、
 * さらに保存のたびに品目マスタへ打鍵途中の名前を登録し、SALE なら
 * 売掛金・出荷番号・在庫まで実際に作ってしまうため却下した。
 *
 * <p>したがってこのテストは「新しいテーブルが増えただけであること」を機械的に固定する。
 */
@DisplayName("V18マイグレーション: 伝票の下書き（独立テーブル）")
class V18MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v18() throws IOException {
        return load("/db/migration/V18__slip_drafts.sql");
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String v18Statements() throws IOException {
        return v18().lines()
                .map(String::trim)
                .filter(l -> !l.isEmpty() && !l.startsWith("--"))
                .reduce("", (a, b) -> a + "\n" + b);
    }

    private static int countOf(String haystack, String needle) {
        int count = 0, from = 0, i;
        while ((i = haystack.indexOf(needle, from)) >= 0) {
            count++;
            from = i + needle.length();
        }
        return count;
    }

    @Test
    @DisplayName("テーブルを1つ足すだけ")
    void createsExactlyOneTable() throws IOException {
        String sql = v18Statements();
        assertThat(sql).contains("CREATE TABLE IF NOT EXISTS slip_drafts");
        assertThat(countOf(sql, "CREATE TABLE")).isEqualTo(1);
    }

    @Test
    @DisplayName("下書きの本体は JSON、一覧用の列は非正規化、楽観ロックあり")
    void hasExpectedColumns() throws IOException {
        String sql = v18Statements();
        assertThat(sql).contains("payload_json  TEXT NOT NULL");
        assertThat(sql).contains("version       INT NOT NULL DEFAULT 0");
        // 一覧を JSON を開かずに描くための列
        assertThat(sql).contains("plate_no");
        assertThat(sql).contains("customer_name");
        assertThat(sql).contains("item_count");
        assertThat(sql).contains("total_amount");
        // 誰の下書きか
        assertThat(sql).contains("operator_id");
    }

    @Test
    @DisplayName("slips には一切触れない — これがこの設計の生命線")
    void doesNotTouchSlips() throws IOException {
        String sql = v18Statements().toUpperCase();
        assertThat(sql).doesNotContain("ALTER TABLE SLIPS");
        assertThat(sql).doesNotContain("SLIPS(");
        assertThat(sql).doesNotContain("REFERENCES SLIPS");
        // slip_no を NULL 許容にする案は採らなかった
        assertThat(sql).doesNotContain("DROP NOT NULL");
    }

    @Test
    @DisplayName("破壊的な操作を含まない")
    void containsNoDestructiveStatements() throws IOException {
        String sql = v18Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP TABLE");
        assertThat(sql).doesNotContain("DROP COLUMN");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("UPDATE ");
    }

    @Test
    @DisplayName("一覧と掃除のための索引がある")
    void hasIndexes() throws IOException {
        String sql = v18Statements();
        assertThat(sql).contains("idx_slip_drafts_operator");
        assertThat(sql).contains("idx_slip_drafts_updated");
    }

    @Test
    @DisplayName("V17 以前のマイグレーションには触れていない")
    void doesNotTouchEarlierMigrations() throws IOException {
        assertThat(load("/db/migration/V17__slips_optimistic_lock.sql"))
                .contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS version");
        // V1 の slip_no は NOT NULL UNIQUE のまま（下書きを別テーブルにしたので緩める必要がない）
        assertThat(load("/db/migration/V1__baseline.sql"))
                .contains("slip_no INT NOT NULL UNIQUE");
    }

    @Test
    @DisplayName("schema.sql ミラー（新規インストール経路にも同じテーブルがある）")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V18");
        assertThat(schema).contains("CREATE TABLE IF NOT EXISTS slip_drafts");
    }
}
