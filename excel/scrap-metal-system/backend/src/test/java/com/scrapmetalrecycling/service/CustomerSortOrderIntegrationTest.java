package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.entity.Customer;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.lang.reflect.Method;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 顧客一覧の既定並び「最終取引▼」を<b>実 PostgreSQL</b>で確かめる。
 *
 * <p>🔴 2026-09-06、Codex の第三者複核が本番で見つけた: 1 頁目 20 件が全部
 * 空日付・0 回だった。原因は {@code ORDER BY last_transaction_at DESC} に
 * <b>NULLS LAST が無い</b>こと —— PostgreSQL の DESC は既定で NULLS FIRST なので、
 * 一度も取引していない 1,808 人が先頭を占めていた。</p>
 *
 * <p>この用例が実 DB を要るのは、欠陥が <b>Java 側では見えない</b>から:
 * {@code LambdaQueryWrapper} の組み立ては成功し、SQL も構文的に正しく、
 * <b>NULL の並び順という DB の既定値</b>だけが違う。文字列を突き合わせる守衛
 * （{@code MapperSqlScopeTest} 系）は ORDER BY 節が「在る」ことしか言えない。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("顧客一覧の既定並び: 最終取引 DESC は NULLS LAST・同値は id で安定")
class CustomerSortOrderIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.empty("postgres:15-alpine")
                    .withDatabaseName("sort_test").withUsername("test").withPassword("test");

    private static JdbcTemplate jdbc;

    @BeforeAll
    static void migrate() {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);

        // 3 種類そろえる: 最近取引・古い取引・一度も取引なし。
        // ⚠️ 「一度も取引なし」を先に入れて id を小さくする —— 欠陥があれば
        //    NULLS FIRST でこの行が先頭に来る。id 順の偶然で通ってしまわないようにする。
        ins(1, "never-A", null);
        ins(2, "never-B", null);
        ins(3, "old-2024", "2024-05-01 10:00");
        ins(4, "recent-tie-low", "2026-09-05 10:00");
        ins(5, "recent-tie-high", "2026-09-05 10:00");   // 同値 —— タイブレークの対象
        ins(6, "newest", "2026-09-06 18:00");
    }

    private static void ins(long id, String name, String lastTx) {
        jdbc.update("INSERT INTO customers(id, name, plate_no, region, last_transaction_at) "
                + "VALUES (?, ?, ?, '相模', ?::timestamp)", id, name, "90" + id, lastTx);
    }

    /** 本番と同じ経路で ORDER BY 節を組み立てる（テスト側に SQL を写さない） */
    private String orderBySql() throws Exception {
        Method m = CustomerService.class.getDeclaredMethod(
                "applySortOrder", LambdaQueryWrapper.class, String.class, String.class);
        m.setAccessible(true);
        LambdaQueryWrapper<Customer> w = new LambdaQueryWrapper<>();
        m.invoke(null2(), w, null, null);          // sortBy = null ＝ 既定
        return w.getSqlSegment();
    }

    /** applySortOrder は状態を持たないので、インスタンスは空でよい */
    private CustomerService null2() throws Exception {
        var ctor = CustomerService.class.getDeclaredConstructors()[0];
        ctor.setAccessible(true);
        Object[] args = new Object[ctor.getParameterCount()];
        return (CustomerService) ctor.newInstance(args);
    }

    private List<String> namesInOrder(String orderBy, int limit, int offset) {
        return jdbc.queryForList("SELECT name FROM customers " + orderBy
                + " LIMIT " + limit + " OFFSET " + offset, String.class);
    }

    @Test
    @DisplayName("🔴 実際に取引した顧客が先頭に来る（NULL は最後 — これが本番で壊れていた）")
    void transactedCustomersComeFirst() throws Exception {
        String orderBy = orderBySql();
        assertThat(orderBy).contains("NULLS LAST");

        assertThat(namesInOrder(orderBy, 4, 0))
                .as("最終取引が新しい順。一度も取引していない never-* が前に来てはいけない")
                .containsExactly("newest", "recent-tie-high", "recent-tie-low", "old-2024");
    }

    @Test
    @DisplayName("一度も取引していない顧客は最後（消えるのではなく、後ろに居る）")
    void neverTransactedGoLast() throws Exception {
        assertThat(namesInOrder(orderBySql(), 6, 0))
                .endsWith("never-B", "never-A")
                .hasSize(6);
    }

    @Test
    @DisplayName("同値はタイブレークで安定 — 頁を跨いで重複も欠落もしない")
    void tiesAreStableAcrossPages() throws Exception {
        String orderBy = orderBySql();
        // 2 件ずつ 3 頁。全部つなげて 6 人ぴったり、重複ゼロ
        List<String> all = new java.util.ArrayList<>();
        for (int page = 0; page < 3; page++) all.addAll(namesInOrder(orderBy, 2, page * 2));
        assertThat(all).doesNotHaveDuplicates().hasSize(6);
        assertThat(all.subList(0, 2)).containsExactly("newest", "recent-tie-high");
        assertThat(all.subList(2, 4))
                .as("同値の 2 人が頁の境界で入れ替わらない（id DESC が効いている）")
                .containsExactly("recent-tie-low", "old-2024");
    }

    @Test
    @DisplayName("ORDER BY 節は 1 つだけ（orderByXxx と last() を併用すると構文が壊れる）")
    void exactlyOneOrderByClause() throws Exception {
        String orderBy = orderBySql();
        assertThat(orderBy.split("(?i)ORDER BY", -1).length - 1).isEqualTo(1);
        // 実際に流して構文を確かめる（文字列を見るだけでは分からない）
        assertThat(jdbc.queryForList("SELECT id FROM customers " + orderBy, Long.class)).hasSize(6);
    }
}
