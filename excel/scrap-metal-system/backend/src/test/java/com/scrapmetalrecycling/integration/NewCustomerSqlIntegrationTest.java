package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.mapper.DailyReportMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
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
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 新規客の判定（{@code NewCustomerSql}）を本物の PG15 で 3 か所とも流す（2026-10-20 総司令）。
 * 本番 10-01〜10-20 で「新規客 517 人」のうち 130 人が老客だった —— Web の伝票は 08-29 からしか無いので、
 * Excel 時代の常連・前から主档のある客が Web で最初の伝票を切った日に新規へ化けていた。
 *
 * <p>3 人を同じ日（10-20）に初めて Web の伝票で来させる:
 * ① Excel の退避履歴あり（老客）② 09-15 に建档・10-20 に初来店（老客）③ 10-20 に建档して来店（新規）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("新規客の判定 SQL（実 DB）")
class NewCustomerSqlIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("new_customer").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private static JdbcTemplate jdbc;
    private SqlSession session;

    private static final LocalDate DAY = LocalDate.of(2026, 10, 20);
    private static final LocalDateTime FROM = DAY.atStartOfDay();
    private static final LocalDateTime TO = DAY.plusDays(1).atStartOfDay();
    private static final LocalDateTime AS_OF = DAY.atTime(19, 0);

    private long excelRegular, septemberCustomer, octoberNew;
    private long excelSlip, septemberSlip, octoberSlip;

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("new-customer", new JdbcTransactionFactory(), src));
        configuration.addMapper(DailyReportMapper.class);
        configuration.addMapper(SlipMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void seed() {
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        session = factory.openSession(true);
        // ① Excel 時代の常連: 主档は今日作り直された形でも、退避した取引があれば老客
        excelRegular = customer("Excel常連", DAY.atTime(8, 0), 12, LocalDateTime.of(2024, 5, 1, 9, 0));
        // ② 9 月に建档、10 月に初めて伝票
        septemberCustomer = customer("九月建档", LocalDateTime.of(2026, 9, 15, 10, 0), 0, null);
        // ③ 今日建档して今日来た本当の新規
        octoberNew = customer("十月新規", DAY.atTime(9, 30), 0, null);
        excelSlip = slip(200001, excelRegular, DAY.atTime(10, 0));
        septemberSlip = slip(200002, septemberCustomer, DAY.atTime(11, 0));
        octoberSlip = slip(200003, octoberNew, DAY.atTime(12, 0));
    }

    @AfterEach
    void close() {
        session.close();
    }

    @Test
    @DisplayName("営業日報: 3 人とも今日が最初の伝票でも、新規は今日建档した 1 人だけ")
    void dailyReportCountsOnlyTrulyNew() {
        Map<Long, Object> isNew = session.getMapper(DailyReportMapper.class).customers(FROM, TO, AS_OF).stream()
                .collect(Collectors.toMap(r -> ((Number) r.get("customer_id")).longValue(), r -> r.get("is_new")));
        assertThat(isNew).containsEntry(excelRegular, false)
                .containsEntry(septemberCustomer, false)
                .containsEntry(octoberNew, true);
    }

    @Test
    @DisplayName("カードの新規客数（本日・今月）: 老客 2 人を数えない")
    void cardNewCustomerCountsSkipPriorRecords() {
        Map<String, Object> n = session.getMapper(SlipMapper.class).notifyNewCustomerCounts(
                FROM, DAY.withDayOfMonth(1).atStartOfDay(), AS_OF, octoberSlip);
        assertThat(((Number) n.get("today")).intValue()).isEqualTo(1);
        assertThat(((Number) n.get("month")).intValue()).isEqualTo(1);
    }

    @Test
    @DisplayName("「初めてのお客様」の札: 老客の印（prior_record）は Excel 履歴・9 月建档で立ち、今日建档では立たない")
    void priorRecordFlagPerCustomer() {
        SlipMapper m = session.getMapper(SlipMapper.class);
        assertThat(prior(m, excelRegular, excelSlip, DAY.atTime(10, 0))).isTrue();
        assertThat(prior(m, septemberCustomer, septemberSlip, DAY.atTime(11, 0))).isTrue();
        assertThat(prior(m, octoberNew, octoberSlip, DAY.atTime(12, 0))).isFalse();
    }

    private static boolean prior(SlipMapper m, long customerId, long slipId, LocalDateTime tx) {
        Map<String, Object> c = m.notifyCustomerStats(customerId, "PURCHASE",
                LocalDateTime.of(2026, 1, 1, 0, 0), tx, AS_OF, slipId);
        assertThat(((Number) c.get("all_visits")).intValue()).isEqualTo(1);   // Web の伝票はどの客も 1 枚だけ
        return Boolean.TRUE.equals(c.get("prior_record"));
    }

    private static long customer(String name, LocalDateTime createdAt, int archived, LocalDateTime archivedFirst) {
        return jdbc.queryForObject("INSERT INTO customers (name, created_at, updated_at, archived_transactions, "
                        + "archived_first_transaction_at) VALUES (?,?,?,?,?) RETURNING id", Long.class,
                name, Timestamp.valueOf(createdAt), Timestamp.valueOf(createdAt), archived,
                archivedFirst == null ? null : Timestamp.valueOf(archivedFirst));
    }

    private static long slip(int no, long customerId, LocalDateTime tx) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no, customer_id, transaction_date, printed_at, slip_type, "
                        + "status, total_amount, is_test) VALUES (?,?,?,?,'PURCHASE','PRINTED',10000,false) RETURNING id",
                Long.class, no, customerId, Timestamp.valueOf(tx), Timestamp.valueOf(tx));
    }
}
