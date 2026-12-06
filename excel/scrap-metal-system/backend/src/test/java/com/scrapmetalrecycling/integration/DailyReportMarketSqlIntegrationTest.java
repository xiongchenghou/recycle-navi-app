package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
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
import java.util.stream.Collectors;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 営業日報「相場と単価」の SQL 3 本を本物の PG15（Flyway 全移行）で流す。
 * Mock では SQL の中身（正味か総重量か・LME を除くか・その日までか）が守れないため（A の変異 gross/nolmeex/noasof）。
 */
@Testcontainers(disabledWithoutDocker = true)
@DisplayName("営業日報の相場 SQL（実 DB）")
class DailyReportMarketSqlIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("daily_report_market").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private static JdbcTemplate jdbc;
    private SqlSession session;
    private DailyReportMapper mapper;

    private static final LocalDate DAY = LocalDate.of(2026, 10, 17);
    private static final LocalDateTime FROM = DAY.atStartOfDay();
    private static final LocalDateTime TO = DAY.plusDays(1).atStartOfDay();
    private static final LocalDateTime AS_OF = DAY.atTime(19, 0);

    @BeforeAll
    static void migrate() {
        DataSource src = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(src).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(src);
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("daily-report", new JdbcTransactionFactory(), src));
        configuration.addMapper(DailyReportMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void open() {
        jdbc.update("DELETE FROM slip_items");
        jdbc.update("DELETE FROM slips");
        jdbc.update("DELETE FROM market_prices");
        session = factory.openSession(true);
        mapper = session.getMapper(DailyReportMapper.class);
    }

    @AfterEach
    void close() {
        session.close();
    }

    private long product(String code, String metal) {
        return jdbc.queryForObject("INSERT INTO products (name, canonical_code, market_metal_type, unit_price) VALUES (?,?,?,0) RETURNING id",
                Long.class, "日報試験" + code, code, metal);
    }

    private long slip(int no, boolean test) {
        return jdbc.queryForObject("INSERT INTO slips (slip_no, transaction_date, slip_type, status, total_amount, is_test)"
                + " VALUES (?,?,'PURCHASE','PRINTED',0,?) RETURNING id", Long.class, no, DAY.atTime(10, 0), test);
    }

    private void item(long slipId, long productId, String category, String gross, String net, String unit, String amount) {
        jdbc.update("INSERT INTO slip_items (slip_id, product_id, category, gross_weight, net_weight, unit_price, amount)"
                        + " VALUES (?,?,?,?,?,?,?)", slipId, productId, category,
                new BigDecimal(gross), new BigDecimal(net), new BigDecimal(unit), new BigDecimal(amount));
    }

    private void price(LocalDate on, String metal, String source, String domestic, String lmeUsd) {
        jdbc.update("INSERT INTO market_prices (price_date, metal_type, source, domestic_price, lme_price_usd) VALUES (?,?,?,?,?)",
                on, metal, source, domestic == null ? null : new BigDecimal(domestic), lmeUsd == null ? null : new BigDecimal(lmeUsd));
    }

    @Test
    @DisplayName("🔴 分類の平均単価の材料は正味重量（総重量ではない）・単価 0 の行とテスト伝票は外す")
    void categoryUsesNetWeight() {
        long cu = product("DRCU", "COPPER");
        long s = slip(960001, false);
        item(s, cu, "線類", "120", "100", "1000", "100000");   // 総 120 ・正味 100
        item(s, cu, "線類", "50", "50", "0", "0");             // 単価 0 の行は平均に入れない
        item(slip(960002, true), cu, "線類", "900", "900", "1", "900");  // テスト伝票

        List<Map<String, Object>> rows = mapper.categoryUnitPrices(FROM, TO, AS_OF);

        assertThat(rows).hasSize(1);
        assertThat((BigDecimal) rows.get(0).get("priced_weight")).isEqualByComparingTo("100");
        assertThat((BigDecimal) rows.get(0).get("priced_amount")).isEqualByComparingTo("100000");
        assertThat(rows.get(0).get("metal")).isEqualTo("COPPER");
    }

    @Test
    @DisplayName("🔴 自社建値は LME を除いた、その日までの最新（翌日以降の値・市場参考価格を拾わない）")
    void selfQuotedExcludesLmeAndFuture() {
        price(DAY.minusDays(1), "COPPER", "JX金属", "2380", null);
        price(DAY, "COPPER", "metals-api(LME)", "1500", "9.9");     // 同じ金属の LME は建値ではない
        price(DAY.plusDays(1), "COPPER", "JX金属", "9999", null);  // その日より後

        Map<String, BigDecimal> m = mapper.selfQuotedAsOf(DAY).stream().collect(Collectors.toMap(
                r -> (String) r.get("metal_type"), r -> (BigDecimal) r.get("domestic_price")));

        assertThat(m).containsOnlyKeys("COPPER");
        assertThat(m.get("COPPER")).isEqualByComparingTo("2380");
    }

    @Test
    @DisplayName("🔴 LME の直近 2 本はその日まで・新しい順（翌日以降の値を前日比に混ぜない）・ドル建て")
    void lmeLatestTwoUpToTheDay() {
        price(DAY.minusDays(2), "COPPER", "metals-api(LME)", "1400", "9.5");
        price(DAY.minusDays(1), "COPPER", "metals-api(LME)", "1450", "9.8");
        price(DAY, "COPPER", "metals-api(LME)", "1500", "9.9");
        price(DAY.plusDays(1), "COPPER", "metals-api(LME)", "9999", "99");
        price(DAY, "COPPER", "JX金属", "2380", null);

        Map<Integer, BigDecimal> byRank = mapper.lmeLatestTwo(DAY).stream().collect(Collectors.toMap(
                r -> ((Number) r.get("rn")).intValue(), r -> (BigDecimal) r.get("price")));

        assertThat(byRank).containsOnlyKeys(1, 2);
        assertThat(byRank.get(1)).isEqualByComparingTo("9.9");
        assertThat(byRank.get(2)).isEqualByComparingTo("9.8");
    }
}
