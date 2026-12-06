package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.util.ExcelSaleLedgerRules;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.Result;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.RowInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerRules.SheetInput;
import com.scrapmetalrecycling.util.ExcelSaleLedgerSql;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.Statement;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 取込の SQL を本物の PG15（Flyway 全移行）へ流す：行数・金額・同じファイルの二度入れ・取り消しの CASCADE。 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("売鉄記録 Excel の取込 SQL（実 DB）")
class ExcelSaleLedgerSqlIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("excel_sale_ledger").withUsername("test").withPassword("test");

    private static DataSource src;
    private static JdbcTemplate jdbc;
    private static final String SHA = "a".repeat(64);

    @BeforeAll
    static void migrate() {
        src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
    }

    @BeforeEach
    void clean() {
        jdbc.update("DELETE FROM excel_sale_ledger_imports");
    }

    private static Result sample() {
        List<String> header = List.of("日付", "品名", "空車重量", "総重量", "重量", "ダスト引き", "正味重量",
                "単価(税抜き)", "単価(税込み)", "金額計", "列1", "会社名");
        return ExcelSaleLedgerRules.apply(List.of(new SheetInput("売鉄記録", List.of(
                new RowInput(1, header),
                new RowInput(2, List.of("46296", "鉄くず", "14000", "15100", "1100", "100", "1000", "50", "55", "55000", "\\", "A'社")),
                new RowInput(3, List.of("46297", "アルミ", "", "121", "121", "", "121", "195", "214.5", "25954.00000000003", "\\", "B社")),
                new RowInput(4, List.of("46297", "鉄くず", "", "", "", "", "0", "", "", "0", "\\", "C社"))))));
    }

    private static void run(String sql) throws Exception {
        try (Connection c = src.getConnection(); Statement st = c.createStatement()) {
            st.execute(sql);
        }
    }

    @Test
    @DisplayName("全行が入り、採用 2 行の金額 80,954 円が imports と一致する（引用符の会社名も壊れない）")
    void importsAllRows() throws Exception {
        run(ExcelSaleLedgerSql.render("売鉄.xlsm", SHA, sample(), "claude-1.2"));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_rows", Integer.class)).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT counted_amount FROM excel_sale_ledger_imports", BigDecimal.class))
                .isEqualByComparingTo("80954");
        assertThat(jdbc.queryForObject("SELECT SUM(amount) FROM excel_sale_ledger_rows WHERE status='COUNTED'", BigDecimal.class))
                .isEqualByComparingTo("80954");
        assertThat(jdbc.queryForObject("SELECT company_name FROM excel_sale_ledger_rows WHERE excel_row = 2", String.class))
                .isEqualTo("A'社");
        assertThat(jdbc.queryForObject("SELECT status FROM excel_sale_ledger_rows WHERE excel_row = 4", String.class))
                .isEqualTo("NEEDS_REVIEW");
    }

    @Test
    @DisplayName("同じファイル（sha256）をもう一度流すと全体が止まり、1 回分だけ残る")
    void sameFileTwiceIsRejected() throws Exception {
        String sql = ExcelSaleLedgerSql.render("売鉄.xlsm", SHA, sample(), "claude-1.2");
        run(sql);
        assertThatThrownBy(() -> run(sql)).hasMessageContaining("uq_excel_sale_ledger_imports_sha");
        try (Connection c = src.getConnection(); Statement st = c.createStatement()) {
            st.execute("ROLLBACK");
        } catch (Exception ignored) {
            // 接続ごとに捨てるので無くてよい
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_imports", Integer.class)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_rows", Integer.class)).isEqualTo(3);
    }

    @Test
    @DisplayName("取り消しは imports の 1 行を消すだけで rows も消える")
    void deleteCascades() throws Exception {
        run(ExcelSaleLedgerSql.render("売鉄.xlsm", SHA, sample(), "claude-1.2"));
        jdbc.update("DELETE FROM excel_sale_ledger_imports WHERE file_sha256 = ?", SHA);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_rows", Integer.class)).isZero();
    }

    @Test
    @DisplayName("採用（COUNTED）なのに金額が 0 の行は DB の CHECK が拒む")
    void countedRowNeedsPositiveAmount() throws Exception {
        run(ExcelSaleLedgerSql.render("売鉄.xlsm", SHA, sample(), "claude-1.2"));
        assertThatThrownBy(() -> jdbc.update("UPDATE excel_sale_ledger_rows SET amount = 0 WHERE excel_row = 2"))
                .hasMessageContaining("ck_excel_sale_ledger_rows_counted");
    }

    @Test
    @DisplayName("行が 1 本欠けた SQL は最後の検算で止まり、何も残らない")
    void finalCheckRejectsMissingRow() throws Exception {
        String sql = ExcelSaleLedgerSql.render("売鉄.xlsm", SHA, sample(), "claude-1.2");
        int first = sql.indexOf("INSERT INTO excel_sale_ledger_rows");
        int end = sql.indexOf(";\n", first) + 2;
        String broken = sql.substring(0, first) + sql.substring(end);
        assertThatThrownBy(() -> run(broken)).hasMessageContaining("excel_sale_ledger: 行数か金額が合わない");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_imports", Integer.class)).isZero();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM excel_sale_ledger_rows", Integer.class)).isZero();
    }
}
