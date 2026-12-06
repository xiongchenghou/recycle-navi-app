package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.mapper.BusinessMonthlyTargetMapper;
import com.scrapmetalrecycling.mapper.DailyReportMapper;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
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
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import static org.assertj.core.api.Assertions.assertThat;


/**
 * 営業日報メールの SQL（作廃の一覧・営業日数・販売の入金・今月の目標）を本物の PG15（Flyway 全移行）で流す。
 * Mock ではテスト伝票・未印刷・取消済み入金を外しているかが守れない。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("営業日報メールの SQL（実 DB）")
class DailyReportEmailSqlIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("daily_report_email").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private static JdbcTemplate jdbc;
    private SqlSession session;
    private DailyReportMapper mapper;
    private BusinessMonthlyTargetMapper targets;

    private static final LocalDate DAY = LocalDate.of(2026, 10, 17);

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("daily-report-email", new JdbcTransactionFactory(), src));
        configuration.addMapper(DailyReportMapper.class);
        configuration.addMapper(BusinessMonthlyTargetMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() {
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM payments");
        jdbc.update("DELETE FROM business_monthly_targets");
        session = factory.openSession(true);
        mapper = session.getMapper(DailyReportMapper.class);
        targets = session.getMapper(BusinessMonthlyTargetMapper.class);
    }

    @AfterEach
    void close() {
        session.close();
    }

    private void slip(int no, LocalDateTime at, String status, boolean test, String amount, String reason) {
        jdbc.update("INSERT INTO slips (slip_no, transaction_date, slip_type, status, total_amount, is_test, cancel_reason, printed_at)"
                + " VALUES (?,?,'PURCHASE',?,?,?,?,?)", no, at, status, new BigDecimal(amount), test, reason,
                "SAVED".equals(status) ? null : at);
    }

    @Test
    @DisplayName("🔴 作廃の一覧はその日の作廃だけ・テスト伝票を外し・番号順")
    void voidedSlipsOnlyLiveVoidOfTheDay() {
        slip(970003, DAY.atTime(15, 0), "VOID", false, "48200", "重複");
        slip(970001, DAY.atTime(9, 0), "VOID", false, "1650", null);
        slip(970002, DAY.atTime(10, 0), "VOID", true, "999", "テスト");
        slip(970004, DAY.atTime(11, 0), "PRINTED", false, "5000", null);
        slip(970005, DAY.minusDays(1).atTime(11, 0), "VOID", false, "7000", "前日");

        List<Map<String, Object>> rows = mapper.voidedSlips(DAY.atStartOfDay(), DAY.plusDays(1).atStartOfDay());

        assertThat(rows).extracting(r -> ((Number) r.get("slip_no")).intValue()).containsExactly(970001, 970003);
        assertThat(rows.get(1).get("cancel_reason")).isEqualTo("重複");
    }

    @Test
    @DisplayName("🔴 営業日数は印刷済みの生きた伝票がある日だけ（作廃・未印刷・テストだけの日は数えない）")
    void activeDaysCountsLiveDaysOnly() {
        slip(971001, DAY.withDayOfMonth(1).atTime(9, 0), "PRINTED", false, "1000", null);
        slip(971002, DAY.withDayOfMonth(1).atTime(15, 0), "PRINTED", false, "1000", null);
        slip(971003, DAY.withDayOfMonth(2).atTime(9, 0), "VOID", false, "1000", null);
        slip(971004, DAY.withDayOfMonth(3).atTime(9, 0), "SAVED", false, "1000", null);
        slip(971005, DAY.withDayOfMonth(4).atTime(9, 0), "PRINTED", true, "1000", null);
        slip(971006, DAY.atTime(9, 0), "PRINTED", false, "1000", null);
        slip(971007, DAY.plusDays(1).atTime(9, 0), "PRINTED", false, "1000", null);

        Integer days = mapper.activeDays(DAY.withDayOfMonth(1).atStartOfDay(), DAY.plusDays(1).atStartOfDay(), DAY.atTime(19, 0));

        assertThat(days).isEqualTo(2);
    }

    @Test
    @DisplayName("販売の入金はその日付の入金だけ・取消済みを外す")
    void saleReceiptsExcludeVoided() {
        jdbc.update("INSERT INTO payments (customer_id, amount, payment_date, status) VALUES (1, 1200000, ?, 'ACTIVE')", DAY);
        jdbc.update("INSERT INTO payments (customer_id, amount, payment_date, status) VALUES (1, 500000, ?, 'VOIDED')", DAY);
        jdbc.update("INSERT INTO payments (customer_id, amount, payment_date, status) VALUES (1, 300000, ?, 'ACTIVE')", DAY.minusDays(1));

        Map<String, Object> r = mapper.saleReceipts(DAY);

        assertThat(((Number) r.get("cnt")).intValue()).isEqualTo(1);
        assertThat((BigDecimal) r.get("amount")).isEqualByComparingTo("1200000");
    }

    @Test
    @DisplayName("今月の目標: 書く・上書き・外す、日報の読み口から同じ値が見える。0 円と月の途中の日は DB が断る")
    void monthlyTargetRoundTrip() {
        LocalDate month = DAY.withDayOfMonth(1);
        assertThat(mapper.monthTarget(month)).isNull();

        targets.upsert(month, new BigDecimal("80000000"), "admin", DAY.atTime(9, 0));
        targets.upsert(month, new BigDecimal("90000000"), "admin2", DAY.atTime(10, 0));
        assertThat(mapper.monthTarget(month)).isEqualByComparingTo("90000000");
        assertThat(targets.find(month).get("updated_by")).isEqualTo("admin2");

        targets.delete(month);
        assertThat(mapper.monthTarget(month)).isNull();

        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                targets.upsert(month, BigDecimal.ZERO, "admin", DAY.atTime(9, 0))).hasMessageContaining("ck_business_monthly_target_positive");
        org.assertj.core.api.Assertions.assertThatThrownBy(() ->
                targets.upsert(DAY, BigDecimal.TEN, "admin", DAY.atTime(9, 0))).hasMessageContaining("ck_business_monthly_target_first_day");
    }
}
