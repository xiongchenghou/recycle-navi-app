package com.scrapmetalrecycling.migration;

import com.baomidou.mybatisplus.annotation.Version;
import com.baomidou.mybatisplus.extension.plugins.inner.OptimisticLockerInnerInterceptor;
import com.baomidou.mybatisplus.extension.plugins.inner.PaginationInnerInterceptor;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.scrapmetalrecycling.entity.Slip;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * V17マイグレーション（伝票の楽観ロック）の構造ガード
 *
 * <p>2 人が同じ伝票を開いて保存すると、後から保存した側が相手の変更を無言で消していた
 * （PUT /slips/{id} は最終書き込み勝ち、競合検知なし）。slips.version を足し、
 * MyBatis-Plus の @Version + OptimisticLockerInnerInterceptor で 409 として検知する。
 *
 * <ul>
 *   <li>足すのは version 列ひとつだけ（既存データは DEFAULT 0）</li>
 *   <li>削除・更新系の DDL/DML は一切含まない</li>
 *   <li>V16 以前のファイルには触れない</li>
 *   <li>列と @Version 注解、インターセプタ登録が揃っていること（片方だけでは無意味）</li>
 * </ul>
 */
@DisplayName("V17マイグレーション: 伝票の楽観ロック")
class V17MigrationTest {

    private String load(String path) throws IOException {
        try (InputStream in = getClass().getResourceAsStream(path)) {
            assertThat(in).as("リソースが存在すること: " + path).isNotNull();
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        }
    }

    private String v17() throws IOException {
        return load("/db/migration/V17__slips_optimistic_lock.sql");
    }

    /** 実行される SQL だけを見る（説明コメントを誤検知しない） */
    private String v17Statements() throws IOException {
        return v17().lines()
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
    @DisplayName("ちょうど1本の ALTER TABLE で version 列だけを足す")
    void addsOnlyVersionColumn() throws IOException {
        String sql = v17Statements();
        assertThat(sql).contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0");
        assertThat(countOf(sql, "ALTER TABLE")).isEqualTo(1);
        assertThat(countOf(sql, "ADD COLUMN")).isEqualTo(1);
    }

    @Test
    @DisplayName("破壊的な操作を含まない（既存データはそのまま）")
    void containsNoDestructiveStatements() throws IOException {
        String sql = v17Statements().toUpperCase();
        assertThat(sql).doesNotContain("DROP");
        assertThat(sql).doesNotContain("DELETE FROM");
        assertThat(sql).doesNotContain("TRUNCATE");
        assertThat(sql).doesNotContain("UPDATE ");
        // 伝票以外のテーブルには触れない
        assertThat(sql).doesNotContain("SLIP_ITEMS");
        assertThat(sql).doesNotContain("CUSTOMERS");
        assertThat(sql).doesNotContain("CASH_");
    }

    @Test
    @DisplayName("V16 以前のマイグレーションには触れていない")
    void doesNotTouchEarlierMigrations() throws IOException {
        assertThat(load("/db/migration/V16__remove_field_operations.sql"))
                .contains("DROP TABLE IF EXISTS weighing_cards");
        assertThat(load("/db/migration/V1__baseline.sql"))
                .contains("CREATE TABLE IF NOT EXISTS slips");
    }

    @Test
    @DisplayName("schema.sql ミラー（新規インストール経路にも同じ列がある）")
    void schemaSqlMirror() throws IOException {
        String schema = load("/schema.sql");
        assertThat(schema).contains("V17");
        assertThat(schema).contains("ALTER TABLE slips ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 0");
    }

    @Test
    @DisplayName("Slip.version に @Version が付いている（列だけ足しても効かない）")
    void slipEntityHasVersionAnnotation() throws NoSuchFieldException {
        var field = Slip.class.getDeclaredField("version");
        assertThat(field.getAnnotation(Version.class))
                .as("@Version が無いと MyBatis-Plus は楽観ロック条件を付けない")
                .isNotNull();
        assertThat(field.getType()).isEqualTo(Integer.class);
    }

    @Test
    @DisplayName("OptimisticLockerInnerInterceptor が Pagination の後に登録されている")
    void interceptorIsRegisteredInOrder() {
        List<?> inners = new MybatisPlusConfig().mybatisPlusInterceptor().getInterceptors();

        int pagination = -1, optimistic = -1;
        for (int i = 0; i < inners.size(); i++) {
            if (inners.get(i) instanceof PaginationInnerInterceptor) pagination = i;
            if (inners.get(i) instanceof OptimisticLockerInnerInterceptor) optimistic = i;
        }
        assertThat(optimistic).as("楽観ロックのインターセプタが登録されていること").isGreaterThanOrEqualTo(0);
        assertThat(pagination).as("ページングのインターセプタが登録されていること").isGreaterThanOrEqualTo(0);
        assertThat(optimistic).as("公式の推奨順序は Pagination の後").isGreaterThan(pagination);
    }
}
