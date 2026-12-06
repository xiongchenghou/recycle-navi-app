package com.scrapmetalrecycling.mapper;

import org.apache.ibatis.annotations.Select;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.Arrays;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 実 Flyway schema と実際の @Select SQL で、販売金額・件数の V48 計上口径を検証する。
 * 既存の Testcontainers/Flyway/JdbcTemplate のみを使い、Spring 全体は起動しない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("販売集計 SQL: 印刷状態ではなく計上済みの伝票を数える")
class SlipSaleStatisticsIntegrationTest {
    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("sale_statistics_test").withUsername("test").withPassword("test");

    private static final LocalDateTime FROM = LocalDateTime.of(2026, 9, 6, 0, 0);
    private static final LocalDateTime TO = FROM.plusDays(1);
    private static JdbcTemplate jdbc;
    private int slipNo;

    @BeforeAll
    static void migrate() throws SQLException {
        DataSource ds = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(ds).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(ds);
    }

    @BeforeEach
    void clearIsolatedFixture() {
        // このクラス専用の使い捨て PostgreSQL。各ケースの母数を独立させる。
        jdbc.update("DELETE FROM slips");
        slipNo = 0;
    }

    @Test
    @DisplayName("未印刷の SAVED でも販売計上済みなら金額・件数に含める")
    void countsConfirmedSavedSale() {
        insert("SALE", "SAVED", true, FROM.plusHours(1), "33000");
        assertTotals(FROM, TO, 1, "33000");
    }

    @ParameterizedTest(name = "type={0}, status={1}, confirmed={2} は販売集計から除外")
    @CsvSource({
            "SALE, PRINTED, false",
            "SALE, SAVED, false",
            "SALE, VOID, true",
            "PURCHASE, PRINTED, true",
            "PURCHASE, SAVED, true"
    })
    void excludesUnconfirmedVoidedAndPurchaseSlips(String type, String status, boolean confirmed) {
        insert(type, status, confirmed, FROM.plusHours(1), "99000");
        assertTotals(FROM, TO, 0, "0");
    }

    @Test
    @DisplayName("印刷済み・旧NULL状態も計上済みSALEなら含め、NULL種別は仕入として除外")
    void usesConfirmationRatherThanPrintStatusWithLegacyNulls() {
        insert("SALE", "PRINTED", true, FROM.plusHours(1), "1100");
        insert("SALE", null, true, FROM.plusHours(2), "2200");
        insert(null, "PRINTED", true, FROM.plusHours(3), "4400");
        assertTotals(FROM, TO, 2, "3300");
    }

    @Test
    @DisplayName("混在した履歴でも販売1件・33000円の同じ母数で集計する")
    void countAndAmountUseTheSameConfirmedSaleScope() {
        insert("SALE", "SAVED", true, FROM.plusHours(1), "33000");
        insert("SALE", "PRINTED", false, FROM.plusHours(2), "44000");
        insert("SALE", "VOID", true, FROM.plusHours(3), "55000");
        insert("PURCHASE", "PRINTED", true, FROM.plusHours(4), "66000");
        assertTotals(FROM, TO, 1, "33000");
    }

    @Test
    @DisplayName("伝票日の開始は含め終了は含めない — 金額と件数が同じ日付境界")
    void usesInclusiveFromAndExclusiveToTransactionDates() {
        insert("SALE", "SAVED", true, FROM.minusSeconds(1), "1100");
        insert("SALE", "SAVED", true, FROM, "33000");
        insert("SALE", "PRINTED", true, TO.minusSeconds(1), "2200");
        insert("SALE", "SAVED", true, TO, "4400");
        assertTotals(FROM, TO, 2, "35200");
        assertTotals(TO, TO.plusDays(1), 1, "4400");
    }

    @Test
    @DisplayName("対象がない期間は金額・件数ともゼロ")
    void returnsZeroForAnEmptyPeriod() {
        assertTotals(FROM, TO, 0, "0");
    }

    private void insert(String type, String status, boolean confirmed, LocalDateTime date, String amount) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, slip_type, status, "
                        + "sale_confirmed_at, total_amount) VALUES (?, ?, ?, ?, ?, ?)",
                ++slipNo, Timestamp.valueOf(date), type, status,
                // 意図的に集計期間外の計上日時を使う。日付の母数は transaction_date。
                confirmed ? Timestamp.valueOf(TO.plusDays(1)) : null, new BigDecimal(amount));
    }

    private void assertTotals(LocalDateTime from, LocalDateTime to, long count, String amount) {
        Object[] dates = {Timestamp.valueOf(from), Timestamp.valueOf(to)};
        assertThat(jdbc.queryForObject(sqlOf("aggregateSaleCount"), Long.class, dates))
                .as("販売件数").isEqualTo(count);
        assertThat(jdbc.queryForObject(sqlOf("aggregateSaleAmount"), BigDecimal.class, dates))
                .as("販売金額").isEqualByComparingTo(amount);
    }

    /** SQLを複製せず、対象Mapperのアノテーションを毎回実行する。 */
    private static String sqlOf(String method) {
        return Arrays.stream(SlipMapper.class.getDeclaredMethods())
                .filter(candidate -> candidate.getName().equals(method))
                .findFirst()
                .map(candidate -> String.join(" ", candidate.getAnnotation(Select.class).value()))
                .orElseThrow(() -> new IllegalArgumentException(method))
                .replaceAll("#\\{\\w+\\}", "?");
    }
}
