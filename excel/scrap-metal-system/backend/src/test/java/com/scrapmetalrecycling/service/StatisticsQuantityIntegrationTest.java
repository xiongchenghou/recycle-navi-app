package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.StatisticsController;
import com.scrapmetalrecycling.dto.DashboardV2DTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.util.JwtUtil;
import org.apache.ibatis.mapping.Environment;
import org.apache.ibatis.session.SqlSession;
import org.apache.ibatis.session.SqlSessionFactory;
import org.apache.ibatis.transaction.jdbc.JdbcTransactionFactory;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real StatisticsService and MyBatis queries against a disposable PostgreSQL 15
 * with all Flyway migrations. No Spring context, schedulers, or external fixture
 * database is started. Every test's slips, details, and master changes roll back. */
@Testcontainers(disabledWithoutDocker = true)
class StatisticsQuantityIntegrationTest {
    private static final LocalDate DAY = LocalDate.of(2026, 9, 15);
    private static final LocalDateTime START = DAY.atStartOfDay();
    private static final LocalDateTime END = DAY.plusDays(1).atStartOfDay();
    private static final String PRODUCT = "数量回帰・同一品目";
    private static final String CATEGORY = "数量回帰・記録時分類";
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("statistics-quantity-test-secret-0123456789abcdef", 3_600_000L);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("statistics_quantity_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private StatisticsService service;
    private int slipNumber;
    private Map<Long, Integer> detailNumbers;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("statistics-quantity", new JdbcTransactionFactory(), source));
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(SlipItemMapper.class);
        configuration.addMapper(CopperPriceMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void prepareRollbackFixture() throws Exception {
        session = factory.openSession(false);
        // Only this class's fresh container. Also isolate against future migration seeds.
        execute("DELETE FROM slips");
        execute("DELETE FROM copper_prices");
        slipNumber = 900_000;
        detailNumbers = new LinkedHashMap<>();
        service = new StatisticsService(session.getMapper(SlipMapper.class), session.getMapper(SlipItemMapper.class),
                mock(CashDepositMapper.class), mock(CashLedgerEntryMapper.class), mock(CashExpenseMapper.class),
                mock(PurchasePaymentMapper.class), mock(ProductCategoryMapper.class), mock(ProductMapper.class),
                session.getMapper(CopperPriceMapper.class), mock(CashSpentService.class));
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void mixedUnitsUseDetailSnapshotsAndKeepOneProductAndOriginalAmountsAndWeights() throws Exception {
        long master = master(PRODUCT, "台", "数量回帰・現在の分類");
        long slip = slip(START.plusHours(10), "PURCHASE", "PRINTED", "999", "1500");
        item(slip, master, PRODUCT, CATEGORY, "kg", "0", "12.50", "1000");
        item(slip, master, PRODUCT, CATEGORY, "本", "3", "3", "500");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "12.50", "本", "3");
        assertThat(dashboard.getTodaySummary().getTotalWeight()).isEqualByComparingTo("999");
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo("1500");
        assertThat(dashboard.getTodaySummary().getSlipCount()).isEqualTo(1);
        assertThat(dashboard.getTopProducts()).hasSize(1);
        DashboardV2DTO.TopProduct top = dashboard.getTopProducts().get(0);
        assertThat(top.getProductName()).isEqualTo(PRODUCT);
        assertThat(top.getCategory()).isEqualTo(CATEGORY);
        assertThat(top.getTotalWeight()).isEqualByComparingTo("15.50");
        assertThat(top.getTotalAmount()).isEqualByComparingTo("1500");
        assertThat(top.getTransactionCount()).isEqualTo(2);
        breakdown(top.getQuantityBreakdown(), 0, 0, "kg", "12.50", "本", "3");
        breakdown(category(dashboard, CATEGORY).getQuantityBreakdown(), 0, 0, "kg", "12.50", "本", "3");
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "kg", "12.50", "本", "3");
    }

    @Test
    void blankUnitsCountNonzeroRowsWithoutGuessingFromTheCurrentMaster() throws Exception {
        long master = master(PRODUCT, "kg", CATEGORY);
        long slip = purchase(DAY, "15", "500");
        item(slip, master, PRODUCT, CATEGORY, null, "0", "10", "100");
        item(slip, master, PRODUCT, CATEGORY, "", "0", "7", "100");
        item(slip, master, PRODUCT, CATEGORY, " \t\n\r\f\u000b　", "0", "-2", "100");
        item(slip, master, PRODUCT, CATEGORY, null, "90", "0", "100");
        item(slip, master, PRODUCT, CATEGORY, " ", "90", null, "100");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "15");
        breakdown(dashboard.getTopProducts().get(0).getQuantityBreakdown(), 0, 0, "kg", "15");
        breakdown(category(dashboard, CATEGORY).getQuantityBreakdown(), 0, 0, "kg", "15");
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "kg", "15");
        breakdown(reportBreakdown(service.getDailyStatistics(DAY).get(0)), 0, 0, "kg", "15");
        breakdown(reportBreakdown(service.getMonthlyStatistics(2026, 9).get(0)), 0, 0, "kg", "15");
    }

    @Test
    void unitWhitespaceIsTrimmedAndZeroTotalsRemainInTheirOwnUnit() throws Exception {
        long slip = purchase(DAY, "8", "900");
        item(slip, PRODUCT, CATEGORY, " \tkg\r　", "0", "2", "100");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "-2", "100");
        item(slip, PRODUCT, CATEGORY, "　本　", "0", "3", "100");
        item(slip, PRODUCT, CATEGORY, "本", "0", "5", "100");
        // A quantity-free adjustment is an amount, not an unknown quantity row.
        item(slip, "数量回帰・調整", CATEGORY, null, "0", "0", "500");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "0", "本", "8");
        breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "kg", "0", "本", "8");
        breakdown(product(dashboard, "数量回帰・調整").getQuantityBreakdown(), 0, 0, "kg", "0");
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo("900");
    }

    @Test
    void emptyUnitIsKgExceptTireNamesWhichAreHonAndNoRowIsEverUnknown() throws Exception {
        // 大王 2026-10-09: 単位は kg か 本 のみ。空→kg、品名に「タイヤ」→本、明記された単位はそのまま。
        long slip = purchase(DAY, "50", "3000");
        for (int i = 0; i < 30; i++) item(slip, PRODUCT, CATEGORY, i % 2 == 0 ? null : "  ", "0", "1", "10");
        item(slip, "アルミホイール付きタイヤ", CATEGORY, null, "0", "4", "400");
        item(slip, "タイヤ(大)", CATEGORY, "", "0", "2", "200");
        item(slip, "タイヤ(大)", CATEGORY, "kg", "0", "9", "900");
        item(slip, "普通品", CATEGORY, "本", "0", "5", "500");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "39", "本", "11");
        breakdown(product(dashboard, "アルミホイール付きタイヤ").getQuantityBreakdown(), 0, 0, "本", "4");
        Map<String, Object> plain = service.getDailyStatistics(DAY).stream()
                .filter(row -> PRODUCT.equals(row.get("productName"))).findFirst().orElseThrow();
        breakdown(reportBreakdown(plain), 0, 0, "kg", "30");
    }

    @Test
    void directNetWeightWithZeroGrossIsIncludedWithDecimalPrecision() throws Exception {
        long slip = purchase(DAY, "99", "300");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "12.34", "100");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "2.66", "200");
        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "15.00");
        assertThat(dashboard.getTodaySummary().getTotalWeight()).isEqualByComparingTo("99");
        assertThat(product(dashboard, PRODUCT).getTotalWeight()).isEqualByComparingTo("15");
    }

    static Stream<Arguments> purchaseScope() {
        return Stream.of(
                Arguments.of("PURCHASE", "PRINTED", true),
                Arguments.of("PURCHASE", "LEDGER_CONFIRMED", true),
                Arguments.of(null, "PRINTED", true),
                Arguments.of(null, "LEDGER_CONFIRMED", true),
                Arguments.of("PURCHASE", "SAVED", false),
                Arguments.of("PURCHASE", "VOID", false),
                Arguments.of("PURCHASE", null, false),
                Arguments.of("SALE", "PRINTED", false),
                Arguments.of("SALE", "LEDGER_CONFIRMED", false));
    }

    @ParameterizedTest(name = "type={0}, status={1}, included={2}")
    @MethodSource("purchaseScope")
    void everyQuantitySurfaceUsesTheExistingPurchaseStatusScope(String type, String status, boolean included)
            throws Exception {
        long slip = slip(START.plusHours(10), type, status, "13", "1300");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "12", "1200");
        item(slip, PRODUCT, CATEGORY, "本", "1", "1", "100");

        DashboardV2DTO dashboard = dashboard();
        assertThat(dashboard.getTodaySummary().getSlipCount()).isEqualTo(included ? 1 : 0);
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo(included ? "1300" : "0");
        if (included) {
            breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "12", "本", "1");
            breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "kg", "12", "本", "1");
            breakdown(category(dashboard, CATEGORY).getQuantityBreakdown(), 0, 0, "kg", "12", "本", "1");
            breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "kg", "12", "本", "1");
            breakdown(reportBreakdown(service.getDailyStatistics(DAY).get(0)), 0, 0, "kg", "12", "本", "1");
            breakdown(reportBreakdown(service.getMonthlyStatistics(2026, 9).get(0)), 0, 0, "kg", "12", "本", "1");
        } else {
            breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0);
            breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0);
            assertThat(dashboard.getCategoryBreakdown()).isEmpty();
            assertThat(dashboard.getTopProducts()).isEmpty();
            assertThat(service.getDailyStatistics(DAY)).isEmpty();
            assertThat(service.getMonthlyStatistics(2026, 9)).isEmpty();
        }
    }

    @Test
    void dayStartsInclusiveAndEndsExclusiveDownToPostgresMicroseconds() throws Exception {
        record(START.minusNanos(1_000), "kg", "90", "9000");
        record(START, "kg", "2", "200");
        record(END.minusNanos(1_000), "本", "3", "300");
        record(END, "kg", "80", "8000");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "2", "本", "3");
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "kg", "2", "本", "3");
        breakdown(category(dashboard, CATEGORY).getQuantityBreakdown(), 0, 0, "kg", "2", "本", "3");
        breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "kg", "2", "本", "3");
        breakdown(reportBreakdown(service.getDailyStatistics(DAY).get(0)), 0, 0, "kg", "2", "本", "3");
        assertThat(dashboard.getTodaySummary().getSlipCount()).isEqualTo(2);
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo("500");
    }

    @Test
    void missingDetailsCountOnlyNonzeroHeadersAndNeverInventAUnitOrProduct() throws Exception {
        purchase(DAY, "22", "2200");
        purchase(DAY, "0", "500");
        long zeroDetails = purchase(DAY, "13", "1300");
        item(zeroDetails, PRODUCT, CATEGORY, "kg", "0", "0", "1300");
        long unknownDetails = purchase(DAY, "1", "100");
        item(unknownDetails, PRODUCT, CATEGORY, null, "0", "1", "100");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 1, "kg", "1");
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 1, "kg", "1");
        breakdown(category(dashboard, CATEGORY).getQuantityBreakdown(), 0, 0, "kg", "1");
        breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "kg", "1");
        breakdown(reportBreakdown(service.getDailyStatistics(DAY).get(0)), 0, 0, "kg", "1");
        breakdown(reportBreakdown(service.getMonthlyStatistics(2026, 9).get(0)), 0, 0, "kg", "1");
        assertThat(dashboard.getTodaySummary().getSlipCount()).isEqualTo(4);
        assertThat(dashboard.getTodaySummary().getTotalWeight()).isEqualByComparingTo("36");
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo("4100");
    }

    @Test
    void aMissingDetailSlipWithNegativeHeaderCountsButNullHeaderAndExcludedSlipsDoNot() throws Exception {
        purchase(DAY, "-5", "-500");
        purchase(DAY, null, "100");
        slip(START, "PURCHASE", "SAVED", "9", "900");
        slip(START, "PURCHASE", "VOID", "9", "900");
        slip(START, "PURCHASE", null, "9", "900");
        slip(START, "SALE", "PRINTED", "9", "900");
        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 1);
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 1);
        assertThat(dashboard.getCategoryBreakdown()).isEmpty();
        assertThat(dashboard.getTopProducts()).isEmpty();
        assertThat(service.getDailyStatistics(DAY)).isEmpty();
    }

    @Test
    void unnamedDetailStillCountsInSummaryAndCategoryButDoesNotInventAProductRow() throws Exception {
        long slip = purchase(DAY, "5", "500");
        item(slip, null, CATEGORY, "kg", "0", "4", "400");
        item(slip, PRODUCT, CATEGORY, "本", "0", "1", "100");

        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "4", "本", "1");
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "kg", "4", "本", "1");
        DashboardV2DTO.CategoryBreakdown category = category(dashboard, CATEGORY);
        breakdown(category.getQuantityBreakdown(), 0, 0, "kg", "4", "本", "1");
        assertThat(category.getItemCount()).isEqualTo(2);
        assertThat(category.getTotalAmount()).isEqualByComparingTo("500");
        assertThat(dashboard.getTopProducts()).hasSize(1);
        breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "本", "1");
        assertThat(product(dashboard, PRODUCT).getTotalAmount()).isEqualByComparingTo("100");
        List<Map<String, Object>> daily = service.getDailyStatistics(DAY);
        List<Map<String, Object>> monthly = service.getMonthlyStatistics(2026, 9);
        assertThat(daily).hasSize(1);
        assertThat(monthly).hasSize(1);
        assertThat(daily.get(0).get("productName")).isEqualTo(PRODUCT);
        breakdown(reportBreakdown(daily.get(0)), 0, 0, "本", "1");
        breakdown(reportBreakdown(monthly.get(0)), 0, 0, "本", "1");
    }

    @Test
    void comparisonUsesTheImmediatelyPreviousEqualLengthPeriodWithIndependentWarnings() throws Exception {
        record(START.minusDays(3), "kg", "90", "9000");
        record(START.minusDays(2), "kg", "2", "200");
        record(START.minusDays(1), "本", "5", "500");
        record(START.minusDays(1).plusHours(1), null, "4", "400");
        purchase(DAY.minusDays(2), "7", "700");
        record(START, "kg", "10", "1000");
        record(START.plusDays(1), "本", "3", "300");

        DashboardV2DTO.TodaySummary summary = service.getDashboardV2(DAY, DAY.plusDays(1)).getTodaySummary();
        breakdown(summary.getQuantityBreakdown(), 0, 0, "kg", "10", "本", "3");
        breakdown(summary.getYesterdayQuantityBreakdown(), 0, 1, "kg", "6", "本", "5");
        assertThat(summary.getYesterdaySlipCount()).isEqualTo(4);
        assertThat(summary.getYesterdayTotalAmount()).isEqualByComparingTo("1800");
        assertThat(summary.getYesterdayTotalWeight()).isEqualByComparingTo("18");
    }

    @Test
    void trendKeepsEachDateSeparateIncludingUnknownMissingAndEmptyDates() throws Exception {
        record(START.minusDays(7), "kg", "90", "9000");
        record(START.minusDays(6), "kg", "5", "500");
        record(START.minusDays(4), null, "2", "200");
        purchase(DAY.minusDays(2), "8", "800");
        record(START, "本", "3", "300");
        DashboardV2DTO dashboard = dashboard();

        assertThat(dashboard.getWeeklyTrend()).hasSize(7);
        breakdown(trend(dashboard, DAY.minusDays(6)).getQuantityBreakdown(), 0, 0, "kg", "5");
        breakdown(trend(dashboard, DAY.minusDays(5)).getQuantityBreakdown(), 0, 0);
        breakdown(trend(dashboard, DAY.minusDays(4)).getQuantityBreakdown(), 0, 0, "kg", "2");
        breakdown(trend(dashboard, DAY.minusDays(2)).getQuantityBreakdown(), 0, 1);
        breakdown(trend(dashboard, DAY).getQuantityBreakdown(), 0, 0, "本", "3");
        assertThat(trend(dashboard, DAY.minusDays(2)).getTotalWeight()).isEqualByComparingTo("8");
    }

    @Test
    void categorySnapshotsStaySeparateAndNullCategoryRemainsUnclassified() throws Exception {
        long master = master(PRODUCT, "台", "数量回帰・現在分類");
        long slip = purchase(DAY, "9", "900");
        item(slip, master, PRODUCT, "数量回帰・旧分類Ａ", "kg", "0", "2", "200");
        item(slip, master, PRODUCT, "数量回帰・旧分類Ｂ", "本", "0", "3", "300");
        item(slip, master, PRODUCT, null, "kg", "0", "4", "400");
        DashboardV2DTO dashboard = dashboard();

        assertThat(dashboard.getCategoryBreakdown()).extracting(DashboardV2DTO.CategoryBreakdown::getCategoryName)
                .containsExactly("未分類", "数量回帰・旧分類Ｂ", "数量回帰・旧分類Ａ");
        breakdown(category(dashboard, "数量回帰・旧分類Ａ").getQuantityBreakdown(), 0, 0, "kg", "2");
        breakdown(category(dashboard, "数量回帰・旧分類Ｂ").getQuantityBreakdown(), 0, 0, "本", "3");
        breakdown(category(dashboard, "未分類").getQuantityBreakdown(), 0, 0, "kg", "4");
        assertThat(dashboard.getTopProducts()).hasSize(1);
        breakdown(product(dashboard, PRODUCT).getQuantityBreakdown(), 0, 0, "kg", "6", "本", "3");
    }

    @Test
    void topTenAreStillRankedByTotalAmountBeforeAddingPerProductUnits() throws Exception {
        long first = purchase(DAY, "5", "20000");
        item(first, "数量回帰・首位", CATEGORY, "kg", "0", "2", "12000");
        item(first, "数量回帰・首位", CATEGORY, "本", "0", "3", "8000");
        for (int rank = 1; rank <= 11; rank++) {
            String amount = String.valueOf(12000 - rank * 1000);
            long slip = purchase(DAY, "1", amount);
            item(slip, "数量回帰・順位" + rank, CATEGORY, "kg", "0", "1", amount);
        }
        DashboardV2DTO dashboard = dashboard();

        assertThat(dashboard.getTopProducts()).hasSize(10);
        assertThat(dashboard.getTopProducts()).extracting(DashboardV2DTO.TopProduct::getProductName)
                .containsExactly("数量回帰・首位", "数量回帰・順位1", "数量回帰・順位2", "数量回帰・順位3",
                        "数量回帰・順位4", "数量回帰・順位5", "数量回帰・順位6", "数量回帰・順位7",
                        "数量回帰・順位8", "数量回帰・順位9");
        DashboardV2DTO.TopProduct firstProduct = dashboard.getTopProducts().get(0);
        assertThat(firstProduct.getTransactionCount()).isEqualTo(2);
        assertThat(firstProduct.getTotalAmount()).isEqualByComparingTo("20000");
        assertThat(firstProduct.getTotalWeight()).isEqualByComparingTo("5");
        breakdown(firstProduct.getQuantityBreakdown(), 0, 0, "kg", "2", "本", "3");
        // Items below the visible top ten still belong to the overall total.
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0, "kg", "13", "本", "3");
        assertThat(dashboard.getTodaySummary().getTotalAmount()).isEqualByComparingTo("86000");
        assertThat(service.getDailyStatistics(DAY)).hasSize(12);
    }

    @Test
    void dailyAndMonthlyReportsKeepTheirExistingProductRowsAndLegacyAliases() throws Exception {
        LocalDateTime monthStart = LocalDate.of(2026, 9, 1).atStartOfDay();
        LocalDateTime nextMonth = LocalDate.of(2026, 10, 1).atStartOfDay();
        record(monthStart.minusNanos(1_000), "kg", "90", "9000");
        record(monthStart, "kg", "2", "200");
        record(START, "本", "3", "300");
        record(nextMonth.minusNanos(1_000), "kg", "4", "400");
        record(nextMonth, "kg", "80", "8000");

        List<Map<String, Object>> daily = service.getDailyStatistics(DAY);
        assertThat(daily).hasSize(1);
        breakdown(reportBreakdown(daily.get(0)), 0, 0, "本", "3");
        List<Map<String, Object>> monthly = service.getMonthlyStatistics(2026, 9);
        assertThat(monthly).hasSize(1);
        Map<String, Object> row = monthly.get(0);
        assertThat(row.get("productName")).isEqualTo(PRODUCT);
        assertThat((BigDecimal) row.get("totalAmount")).isEqualByComparingTo("900");
        assertThat((BigDecimal) row.get("totalWeight")).isEqualByComparingTo("9");
        assertThat(row.get("count")).isEqualTo(3);
        assertThat(row.get("transactionCount")).isEqualTo(3);
        breakdown(reportBreakdown(row), 0, 0, "kg", "6", "本", "3");
    }

    @Test
    void emptyRangeHasExplicitEmptyBreakdownsAndZeroWarningCounts() {
        DashboardV2DTO dashboard = dashboard();
        breakdown(dashboard.getTodaySummary().getQuantityBreakdown(), 0, 0);
        breakdown(dashboard.getTodaySummary().getYesterdayQuantityBreakdown(), 0, 0);
        assertThat(dashboard.getWeeklyTrend()).hasSize(7);
        dashboard.getWeeklyTrend().forEach(day -> breakdown(day.getQuantityBreakdown(), 0, 0));
        assertThat(dashboard.getCategoryBreakdown()).isEmpty();
        assertThat(dashboard.getTopProducts()).isEmpty();
        assertThat(service.getDailyStatistics(DAY)).isEmpty();
        assertThat(service.getMonthlyStatistics(2026, 9)).isEmpty();
    }

    @Test
    void allTimeHasNoInventedComparisonQuantityOrWarnings() throws Exception {
        record(LocalDate.of(2021, 1, 1).atStartOfDay(), "kg", "2", "200");
        DashboardV2DTO.TodaySummary summary = service.getDashboardV2(null, null).getTodaySummary();
        breakdown(summary.getQuantityBreakdown(), 0, 0, "kg", "2");
        breakdown(summary.getYesterdayQuantityBreakdown(), 0, 0);
        assertThat(summary.getYesterdaySlipCount()).isZero();
    }

    @Test
    void nonAdminTrendRestrictionDoesNotExposePriorDaysQuantityOrWarnings() throws Exception {
        record(START.minusDays(1), "kg", "999", "99900");
        purchase(DAY.minusDays(1), "7", "700");
        record(START, "本", "3", "300");

        DashboardV2DTO restricted = service.getDashboardV2(DAY, DAY, true);
        assertThat(restricted.getTodaySummary().getYesterdayQuantityBreakdown()).isNull();
        assertThat(restricted.getTodaySummary().getYesterdayTotalWeight()).isEqualByComparingTo("1006");
        assertThat(restricted.getWeeklyTrend()).hasSize(1);
        assertThat(restricted.getWeeklyTrend().get(0).getDate()).isEqualTo("09/15");
        breakdown(restricted.getWeeklyTrend().get(0).getQuantityBreakdown(), 0, 0, "本", "3");
        DashboardV2DTO admin = service.getDashboardV2(DAY, DAY, false);
        assertThat(admin.getWeeklyTrend()).hasSize(7);
        breakdown(trend(admin, DAY.minusDays(1)).getQuantityBreakdown(), 0, 1, "kg", "999");
    }

    @Test
    void signedOperatorApiClampsRequestedDatesAndDoesNotExposeTheNewComparisonField() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Asia/Tokyo"));
        record(today.minusDays(1).atStartOfDay(), "kg", "777", "77700");
        record(today.atStartOfDay(), "本", "3", "300");
        MockMvc mvc = api();
        JsonNode response = JSON.readTree(mvc.perform(authorized("/api/stats/dashboard-v2", "OPERATOR")
                        .param("from", "2020-01-01").param("to", "2099-12-31"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());

        JsonNode summary = response.path("todaySummary");
        assertThat(summary.has("yesterdayQuantityBreakdown")).isFalse();
        assertThat(summary.path("yesterdayTotalWeight").decimalValue()).isEqualByComparingTo("777");
        assertThat(summary.path("quantityBreakdown").path("quantities").size()).isEqualTo(1);
        assertThat(summary.path("quantityBreakdown").path("quantities").get(0).path("unit").asText()).isEqualTo("本");
        assertThat(summary.path("quantityBreakdown").path("quantities").get(0).path("quantity").decimalValue())
                .isEqualByComparingTo("3");
        assertThat(response.path("weeklyTrend").size()).isEqualTo(1);
        assertThat(response.path("weeklyTrend").get(0).path("date").asText())
                .isEqualTo(today.format(DateTimeFormatter.ofPattern("MM/dd")));
        assertThat(summary.path("quantityBreakdown").path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(summary.path("quantityBreakdown").path("missingDetailSlips").isIntegralNumber()).isTrue();
        mvc.perform(authorized("/api/stats/daily", "OPERATOR").param("date", today.toString()))
                .andExpect(status().isForbidden());
        mvc.perform(authorized("/api/stats/monthly", "OPERATOR").param("year", "2026").param("month", "9"))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/stats/dashboard-v2").contextPath("/api"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void signedAdminApiSerializesCompatibleDashboardAndReportQuantityShapes() throws Exception {
        long slip = purchase(DAY, "100", "1300");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "12", "1000");
        item(slip, PRODUCT, CATEGORY, "本", "0", "3", "200");
        item(slip, PRODUCT, CATEGORY, null, "0", "4", "100");
        purchase(DAY, "5", "500");
        record(START.minusDays(1), "kg", "7", "700");
        MockMvc mvc = api();
        JsonNode response = JSON.readTree(mvc.perform(authorized("/api/stats/dashboard-v2", "ADMIN")
                        .param("from", DAY.toString()).param("to", DAY.toString()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        JsonNode summary = response.path("todaySummary");
        assertThat(summary.path("totalWeight").decimalValue()).isEqualByComparingTo("105");
        assertThat(summary.path("totalAmount").decimalValue()).isEqualByComparingTo("1800");
        assertThat(summary.path("quantityBreakdown").path("quantities").size()).isEqualTo(2);
        assertThat(summary.path("quantityBreakdown").path("unknownUnitRows").asLong()).isEqualTo(0);
        assertThat(summary.path("quantityBreakdown").path("missingDetailSlips").asLong()).isEqualTo(1);
        assertThat(summary.path("yesterdayQuantityBreakdown").path("quantities").get(0).path("quantity").decimalValue())
                .isEqualByComparingTo("7");

        for (MockHttpServletRequestBuilder request : List.of(
                authorized("/api/stats/daily", "ADMIN").param("date", DAY.toString()),
                authorized("/api/stats/monthly", "ADMIN").param("year", "2026").param("month", "9"))) {
            JsonNode report = JSON.readTree(mvc.perform(request).andExpect(status().isOk())
                    .andReturn().getResponse().getContentAsByteArray());
            assertThat(report.isArray()).isTrue();
            assertThat(report.size()).isEqualTo(1);
            JsonNode row = report.get(0);
            assertThat(row.path("productName").asText()).isEqualTo(PRODUCT);
            assertThat(row.path("count")).isEqualTo(row.path("transactionCount"));
            assertThat(row.path("quantityBreakdown").path("quantities").size()).isEqualTo(2);
            assertThat(row.path("quantityBreakdown").path("unknownUnitRows").asLong()).isZero();
            assertThat(row.path("quantityBreakdown").path("missingDetailSlips").asLong()).isZero();
        }
    }

    @Test
    void customerUnitsFollowIdentityAcrossRenamesWithoutMergingSameNamesOrUnlinkedSlips() throws Exception {
        String sameName = "数量回帰・同名の顧客";
        long firstCustomer = customer(sameName);
        long secondCustomer = customer(sameName);
        long first = customerPurchase(firstCustomer, "数量回帰・改名前", "7", "1000");
        item(first, PRODUCT, CATEGORY, "kg", "0", "2", "200");
        long renamed = customerPurchase(firstCustomer, "数量回帰・別の旧表記", "8", "2000");
        item(renamed, PRODUCT, CATEGORY, "本", "0", "3", "300");
        long sameNamedPerson = customerPurchase(secondCustomer, sameName, "20", "2500");
        item(sameNamedPerson, PRODUCT, CATEGORY, "kg", "0", "20", "2200");
        long unlinkedFirst = customerPurchase(null, sameName, "1", "1500");
        item(unlinkedFirst, PRODUCT, CATEGORY, "台", "0", "1", "100");
        long unlinkedSecond = customerPurchase(null, sameName, "3", "2500");
        item(unlinkedSecond, PRODUCT, CATEGORY, "台", "0", "3", "300");

        JsonNode rows = JSON.valueToTree(service.getCustomerContribution(DAY, DAY, 20));
        assertThat(rows.size()).isEqualTo(3);
        JsonNode firstRow = jsonRow(rows, "customerId", String.valueOf(firstCustomer));
        JsonNode secondRow = jsonRow(rows, "customerId", String.valueOf(secondCustomer));
        JsonNode unlinkedRow = rows.get(0);
        assertThat(firstRow.path("customerName").asText()).isEqualTo(sameName);
        assertThat(firstRow.path("slipCount").asInt()).isEqualTo(2);
        jsonBreakdown(firstRow.path("quantityBreakdown"), 0, 0, "kg", "2", "本", "3");
        jsonBreakdown(secondRow.path("quantityBreakdown"), 0, 0, "kg", "20");
        jsonNull(unlinkedRow, "customerId");
        assertThat(unlinkedRow.path("slipCount").asInt()).isEqualTo(2);
        jsonBreakdown(unlinkedRow.path("quantityBreakdown"), 0, 0, "台", "4");
        jsonDecimal(firstRow, "totalAmount", "3000");
        jsonDecimal(firstRow, "totalWeight", "15");
        jsonDecimal(firstRow, "avgUnitPrice", "200");
        jsonDecimal(firstRow, "sharePercent", "31.58");
        jsonDecimal(unlinkedRow, "sharePercent", "42.11");

        JsonNode limited = JSON.valueToTree(service.getCustomerContribution(DAY, DAY, 2));
        assertThat(limited.size()).isEqualTo(2);
        jsonDecimal(limited.get(0), "totalAmount", "4000");
        assertThat(limited.get(1).path("customerId").asLong()).isEqualTo(firstCustomer);
        jsonBreakdown(limited.get(1).path("quantityBreakdown"), 0, 0, "kg", "2", "本", "3");
    }

    @Test
    void customerAveragesUseOnlyAmountsWithNonzeroKnownQuantityAndKeepExcludedAmountsDisjoint() throws Exception {
        long currentMaster = master(PRODUCT, "台", "数量回帰・現在分類");
        long slip = purchase(DAY, "999", "7777");
        item(slip, currentMaster, PRODUCT, CATEGORY, " kg ", "0", "10", "1000");
        item(slip, currentMaster, PRODUCT, CATEGORY, "kg", "0", "-2", "-100");
        item(slip, currentMaster, PRODUCT, CATEGORY, "本", "0", "3", "1000");
        item(slip, currentMaster, PRODUCT, CATEGORY, "kg", "0", "0", "500");
        item(slip, currentMaster, PRODUCT, CATEGORY, null, "0", "5", "200");
        item(slip, currentMaster, PRODUCT, CATEGORY, "　", "0", "0", "70");
        item(slip, currentMaster, PRODUCT, CATEGORY, "kg", "0", null, "30");
        purchase(DAY, "2", "123");

        JsonNode row = JSON.valueToTree(service.getCustomerContribution(DAY, DAY, 20)).get(0);
        jsonBreakdown(row.path("quantityBreakdown"), 0, 1, "kg", "13", "本", "3");
        JsonNode averages = row.path("unitAverages");
        assertThat(averages.isArray()).isTrue();
        assertThat(averages.size()).isEqualTo(2);
        unitAverage(averages, "kg", "13", "1100", "84.62");
        unitAverage(averages, "本", "3", "1000", "333.33");
        excluded(row.path("excludedAmounts"), "600", "0");
        jsonDecimal(row, "totalAmount", "7900");
        jsonDecimal(row, "totalWeight", "1001");
        jsonDecimal(row, "avgUnitPrice", "7.89");
        jsonDecimal(row, "sharePercent", "100");
        assertThat(row.path("slipCount").asInt()).isEqualTo(2);
    }

    @Test
    void customerUnitAveragesRetainRecordedZeroAndNegativeTotalsWithoutDividingAndRoundHalfUp() throws Exception {
        long slip = purchase(DAY, "123", "9999");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "2", "100");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "-2", "50");
        item(slip, PRODUCT, CATEGORY, "本", "0", "-3", "-300");
        item(slip, PRODUCT, CATEGORY, "台", "0", "0", "20");
        item(slip, PRODUCT, CATEGORY, "枚", "0", "8", "1");

        JsonNode row = JSON.valueToTree(service.getCustomerContribution(DAY, DAY, 20)).get(0);
        jsonBreakdown(row.path("quantityBreakdown"), 0, 0, "kg", "0", "本", "-3", "台", "0", "枚", "8");
        JsonNode averages = row.path("unitAverages");
        assertThat(averages.size()).isEqualTo(4);
        unitAverage(averages, "kg", "0", "150", null);
        unitAverage(averages, "本", "-3", "-300", null);
        unitAverage(averages, "台", "0", "0", null);
        unitAverage(averages, "枚", "8", "1", "0.13");
        excluded(row.path("excludedAmounts"), "20", "0");
    }

    @Test
    void extendedPurchaseReportsUseTheOriginalStatusTypeAndMicrosecondDateBoundaries() throws Exception {
        long start = slip(START, "PURCHASE", "PRINTED", "2", "200");
        item(start, PRODUCT, "銅類", "kg", "0", "2", "200");
        long end = slip(END.minusNanos(1_000), null, "LEDGER_CONFIRMED", "3", "300");
        item(end, PRODUCT, "銅類", "本", "0", "3", "300");
        for (LocalDateTime outside : List.of(START.minusNanos(1_000), END)) {
            long slip = slip(outside, "PURCHASE", "PRINTED", "90", "9000");
            item(slip, PRODUCT, "銅類", "台", "0", "90", "9000");
        }
        for (String status : new String[]{"SAVED", "VOID", null}) {
            long slip = slip(START.plusHours(1), "PURCHASE", status, "80", "8000");
            item(slip, PRODUCT, "銅類", null, "0", "80", "8000");
        }
        long sale = slip(START.plusHours(2), "SALE", "PRINTED", "70", "7000");
        item(sale, PRODUCT, "銅類", "台", "0", "70", "7000");

        JsonNode customers = JSON.valueToTree(service.getCustomerContribution(DAY, DAY, 20));
        assertThat(customers.size()).isEqualTo(1);
        jsonBreakdown(customers.get(0).path("quantityBreakdown"), 0, 0, "kg", "2", "本", "3");
        jsonDecimal(customers.get(0), "totalAmount", "500");
        excluded(customers.get(0).path("excludedAmounts"), "0", "0");
        JsonNode copper = JSON.valueToTree(service.getCopperCorrelation(DAY, DAY));
        jsonBreakdown(copper.get(0).path("quantityBreakdown"), 0, 0, "kg", "2", "本", "3");
        jsonDecimal(copper.get(0), "purchaseAmount", "500");
        JsonNode margin = JSON.valueToTree(service.getProductMargin(DAY, DAY)).get(0);
        jsonBreakdown(margin.path("purchaseQuantityBreakdown"), 0, 0, "kg", "2", "本", "3");
        jsonDecimal(margin, "purchaseAmount", "500");
    }

    @Test
    void marginPairsOnlyTheSameUnitAndSeparatesZeroQuantityChargesFromUnknownAmounts() throws Exception {
        long master = master(PRODUCT, "枚", "数量回帰・現在分類");
        long purchase = purchase(DAY, "777", "99999");
        item(purchase, master, PRODUCT, CATEGORY, "kg", "0", "10", "1000");
        item(purchase, master, PRODUCT, CATEGORY, " kg ", "0", "-2", "-100");
        item(purchase, master, PRODUCT, CATEGORY, "本", "0", "2", "400");
        item(purchase, master, PRODUCT, CATEGORY, "kg", "0", "0", "300");
        item(purchase, master, PRODUCT, CATEGORY, null, "0", "3", "50");
        item(purchase, master, PRODUCT, CATEGORY, "　", "0", "0", "70");
        item(purchase, master, PRODUCT, CATEGORY, "kg", "0", null, "30");
        long sale = slip(START.plusHours(12), "SALE", "PRINTED", "999", "88888");
        item(sale, master, PRODUCT, CATEGORY, "kg", "0", "4", "600");
        item(sale, master, PRODUCT, CATEGORY, "台", "0", "1", "500");
        item(sale, master, PRODUCT, CATEGORY, null, "0", "2", "80");
        item(sale, master, PRODUCT, CATEGORY, "本", "0", "0", "20");
        purchase(DAY, "50", "5000");

        JsonNode row = JSON.valueToTree(service.getProductMargin(DAY, DAY)).get(0);
        jsonBreakdown(row.path("purchaseQuantityBreakdown"), 0, 0, "kg", "11", "本", "2");
        jsonBreakdown(row.path("saleQuantityBreakdown"), 0, 0, "kg", "6", "台", "1", "本", "0");
        excluded(row.path("purchaseExcludedAmounts"), "400", "0");
        excluded(row.path("saleExcludedAmounts"), "20", "0");
        JsonNode units = row.path("unitMargins");
        assertThat(units.size()).isEqualTo(3);
        JsonNode kg = jsonRow(units, "unit", "kg");
        unitMarginSide(kg, "purchase", "11", "950", "86.36");
        unitMarginSide(kg, "sale", "6", "680", "113.33");
        jsonDecimal(kg, "margin", "26.97");
        JsonNode counted = jsonRow(units, "unit", "本");
        unitMarginSide(counted, "purchase", "2", "400", "200");
        unitMarginSide(counted, "sale", "0", "0", null);
        jsonNull(counted, "margin");
        JsonNode saleOnlyUnit = jsonRow(units, "unit", "台");
        unitMarginSide(saleOnlyUnit, "purchase", null, null, null);
        unitMarginSide(saleOnlyUnit, "sale", "1", "500", "500");
        jsonNull(saleOnlyUnit, "margin");
        // Original product totals come from all detail rows, not the slip headers or the new denominator.
        jsonDecimal(row, "purchaseWeight", "13");
        jsonDecimal(row, "purchaseAmount", "1750");
        jsonDecimal(row, "purchaseAvgPrice", "134.62");
        jsonDecimal(row, "saleWeight", "7");
        jsonDecimal(row, "saleAmount", "1200");
        jsonDecimal(row, "saleAvgPrice", "171.43");
        jsonDecimal(row, "margin", "36.81");
    }

    @Test
    void marginPreservesPurchaseRankingThenSaleOnlyRowsAndMissingSidesRemainAbsent() throws Exception {
        long higher = purchase(DAY, "2", "200");
        item(higher, "数量回帰・上位", CATEGORY, "kg", "0", "2", "200");
        long lower = purchase(DAY, "1", "100");
        item(lower, "数量回帰・下位", CATEGORY, "本", "0", "1", "100");
        long sale = slip(START.plusHours(12), "SALE", "PRINTED", "3", "9000");
        item(sale, "数量回帰・売却のみ", CATEGORY, "台", "0", "3", "9000");

        JsonNode rows = JSON.valueToTree(service.getProductMargin(DAY, DAY));
        assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("productName").asText()).isEqualTo("数量回帰・上位");
        assertThat(rows.get(1).path("productName").asText()).isEqualTo("数量回帰・下位");
        assertThat(rows.get(2).path("productName").asText()).isEqualTo("数量回帰・売却のみ");
        JsonNode purchaseUnit = jsonRow(rows.get(0).path("unitMargins"), "unit", "kg");
        unitMarginSide(purchaseUnit, "purchase", "2", "200", "100");
        unitMarginSide(purchaseUnit, "sale", null, null, null);
        jsonNull(purchaseUnit, "margin");
        jsonNull(rows.get(0), "saleWeight");
        JsonNode saleUnit = jsonRow(rows.get(2).path("unitMargins"), "unit", "台");
        unitMarginSide(saleUnit, "purchase", null, null, null);
        unitMarginSide(saleUnit, "sale", "3", "9000", "3000");
        jsonNull(saleUnit, "margin");
        jsonNull(rows.get(2), "purchaseWeight");
    }

    @Test
    void marginSalesKeepThePrintedScopeRatherThanUsingSaleConfirmationAndAvoidNonpositiveDivision() throws Exception {
        long purchase = purchase(DAY, "2", "200");
        item(purchase, PRODUCT, CATEGORY, "kg", "0", "2", "200");
        long printed = slip(START, "SALE", "PRINTED", "2", "300");
        item(printed, PRODUCT, CATEGORY, "kg", "0", "2", "300");
        long ledger = slip(END.minusNanos(1_000), "SALE", "LEDGER_CONFIRMED", "-2", "-100");
        item(ledger, PRODUCT, CATEGORY, "kg", "0", "-2", "-100");
        for (String status : new String[]{"SAVED", "VOID", null}) {
            long excluded = slip(START.plusHours(2), "SALE", status, "90", "9000");
            execute("UPDATE slips SET sale_confirmed_at=? WHERE id=?", START.plusHours(3), excluded);
            item(excluded, PRODUCT, CATEGORY, "本", "0", "90", "9000");
        }
        for (LocalDateTime outside : List.of(START.minusNanos(1_000), END)) {
            long excluded = slip(outside, "SALE", "PRINTED", "80", "8000");
            item(excluded, PRODUCT, CATEGORY, "台", "0", "80", "8000");
        }

        JsonNode row = JSON.valueToTree(service.getProductMargin(DAY, DAY)).get(0);
        jsonBreakdown(row.path("saleQuantityBreakdown"), 0, 0, "kg", "0");
        jsonDecimal(row, "saleAmount", "200");
        jsonDecimal(row, "saleWeight", "0");
        JsonNode kg = jsonRow(row.path("unitMargins"), "unit", "kg");
        unitMarginSide(kg, "purchase", "2", "200", "100");
        unitMarginSide(kg, "sale", "0", "200", null);
        jsonNull(kg, "margin");
        jsonNull(row, "saleAvgPrice");
        excluded(row.path("saleExcludedAmounts"), "0", "0");
    }

    @Test
    void copperUnitsUseSnapshotCategoryWithoutTurningCountedOrUnknownQuantitiesIntoKilograms() throws Exception {
        long master = master(PRODUCT, "台", "数量回帰・現在は非銅類");
        long slip = purchase(DAY, "999", "99999");
        item(slip, master, PRODUCT, "銅類", "kg", "0", "2", "200");
        item(slip, master, PRODUCT, "銅類", "本", "0", "3", "900");
        item(slip, master, PRODUCT, "銅類", null, "0", "4", "80");
        item(slip, master, PRODUCT, "銅類", "kg", "0", "0", "20");
        item(slip, master, PRODUCT, "銅類", "kg", "0", null, "30");
        item(slip, master, PRODUCT, "非銅類", "kg", "0", "50", "5000");
        purchase(DAY, "100", "10000");
        copperPrice(DAY, "1500");
        copperPrice(DAY.plusDays(2), "1600");

        JsonNode points = JSON.valueToTree(service.getCopperCorrelation(DAY, DAY.plusDays(2)));
        assertThat(points.size()).isEqualTo(3);
        JsonNode first = points.get(0);
        jsonBreakdown(first.path("quantityBreakdown"), 0, 0, "kg", "6", "本", "3");
        excluded(first.path("excludedAmounts"), "50", "0");
        jsonDecimal(first, "purchaseWeight", "9");
        jsonDecimal(first, "purchaseAmount", "1230");
        jsonDecimal(first, "copperPrice", "1500");
        assertThat(points.get(1).path("date").asText()).isEqualTo(DAY.plusDays(1).toString());
        jsonNull(points.get(1), "copperPrice");
        jsonBreakdown(points.get(1).path("quantityBreakdown"), 0, 0);
        excluded(points.get(1).path("excludedAmounts"), "0", "0");
        jsonDecimal(points.get(1), "purchaseAmount", "0");
        jsonBreakdown(points.get(2).path("quantityBreakdown"), 0, 0);
        jsonDecimal(points.get(2), "copperPrice", "1600");
    }

    @Test
    void copperLatestIdCompatibilityBranchRestoresTheCurrentSchemaUniqueConstraint() throws Exception {
        // Current Flyway schema permits one price per day. Only this rollback-only
        // compatibility fixture represents an older schema with duplicate daily rows.
        execute("ALTER TABLE copper_prices DROP CONSTRAINT copper_prices_price_date_key");
        try {
            copperPrice(DAY.minusDays(1), "9000");
            copperPrice(DAY, "1700");
            copperPrice(DAY, "1500");
            copperPrice(DAY.plusDays(1), "8000");
            JsonNode points = JSON.valueToTree(service.getCopperCorrelation(DAY, DAY));
            assertThat(points.size()).isEqualTo(1);
            jsonDecimal(points.get(0), "copperPrice", "1500");
            jsonBreakdown(points.get(0).path("quantityBreakdown"), 0, 0);
            excluded(points.get(0).path("excludedAmounts"), "0", "0");
        } finally {
            session.rollback(true);
            session.clearCache();
            try (PreparedStatement statement = session.getConnection().prepareStatement(
                    "SELECT COUNT(*) FROM pg_constraint WHERE conrelid='copper_prices'::regclass "
                            + "AND conname='copper_prices_price_date_key' AND contype='u'");
                 ResultSet result = statement.executeQuery()) {
                result.next();
                assertThat(result.getInt(1)).as("transaction rollback restores the current-schema uniqueness").isEqualTo(1);
            }
        }
    }

    @Test
    void extendedReportsHaveExplicitEmptyContractsAndRejectAnInvertedRangeWithoutRows() {
        assertThat(service.getCustomerContribution(DAY, DAY, 20)).isEmpty();
        assertThat(service.getProductMargin(DAY, DAY)).isEmpty();
        JsonNode copper = JSON.valueToTree(service.getCopperCorrelation(DAY, DAY.plusDays(1)));
        assertThat(copper.size()).isEqualTo(2);
        copper.forEach(point -> {
            jsonBreakdown(point.path("quantityBreakdown"), 0, 0);
            excluded(point.path("excludedAmounts"), "0", "0");
            jsonNull(point, "copperPrice");
        });
        assertThat(service.getCustomerContribution(DAY.plusDays(1), DAY, 20)).isEmpty();
        assertThat(service.getProductMargin(DAY.plusDays(1), DAY)).isEmpty();
        assertThat(service.getCopperCorrelation(DAY.plusDays(1), DAY)).isEmpty();
    }

    @ParameterizedTest(name = "{0}: signed ADMIN can read, OPERATOR and anonymous cannot")
    @ValueSource(strings = {"customer-contribution", "product-margin", "copper-correlation"})
    void extendedReportApisSerializeUnitContractsOnlyForAdmins(String endpoint) throws Exception {
        long slip = purchase(DAY, "123", "9999");
        item(slip, PRODUCT, "銅類", "kg", "0", "2", "200");
        item(slip, PRODUCT, "銅類", "本", "0", "3", "600");
        item(slip, PRODUCT, "銅類", null, "0", "4", "50");
        item(slip, PRODUCT, "銅類", null, "0", "0", "70");
        String path = "/api/stats/" + endpoint;
        MockMvc mvc = api();
        JsonNode response = JSON.readTree(mvc.perform(authorized(path, "ADMIN")
                        .param("dateFrom", DAY.toString()).param("dateTo", DAY.toString()))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertThat(response.isArray()).isTrue();
        assertThat(response.size()).isEqualTo(1);
        JsonNode row = response.get(0);
        String quantityField = endpoint.equals("product-margin") ? "purchaseQuantityBreakdown" : "quantityBreakdown";
        String excludedField = endpoint.equals("product-margin") ? "purchaseExcludedAmounts" : "excludedAmounts";
        jsonBreakdown(row.path(quantityField), 0, 0, "kg", "6", "本", "3");
        excluded(row.path(excludedField), "70", "0");
        if (endpoint.equals("customer-contribution")) {
            unitAverage(row.path("unitAverages"), "kg", "6", "250", "41.67");
            jsonDecimal(row, "totalAmount", "9999");
        } else if (endpoint.equals("product-margin")) {
            JsonNode unit = jsonRow(row.path("unitMargins"), "unit", "kg");
            unitMarginSide(unit, "purchase", "6", "250", "41.67");
            unitMarginSide(unit, "sale", null, null, null);
            jsonNull(unit, "margin");
            jsonDecimal(row, "purchaseAmount", "920");
        } else {
            jsonDecimal(row, "purchaseAmount", "920");
            jsonNull(row, "copperPrice");
        }
        mvc.perform(authorized(path, "OPERATOR").param("dateFrom", DAY.toString()).param("dateTo", DAY.toString()))
                .andExpect(status().isForbidden());
        mvc.perform(get(path).contextPath("/api").param("dateFrom", DAY.toString()).param("dateTo", DAY.toString()))
                .andExpect(status().isUnauthorized());
    }

    private JsonNode jsonRow(JsonNode rows, String field, String value) {
        assertThat(rows.isArray()).as("%s lookup requires an array", field).isTrue();
        for (JsonNode row : rows) if (value.equals(row.path(field).asText())) return row;
        throw new AssertionError("Missing " + field + "=" + value + " in " + rows);
    }

    private void jsonDecimal(JsonNode row, String field, String expected) {
        assertThat(row.path(field).isNumber()).as("%s is a JSON number", field).isTrue();
        assertThat(row.path(field).decimalValue()).as(field).isEqualByComparingTo(expected);
    }

    private void jsonNull(JsonNode row, String field) {
        JsonNode value = row.path(field);
        assertThat(value.isNull() || value.isMissingNode()).as("%s is null or omitted under NON_NULL", field).isTrue();
    }

    private void jsonBreakdown(JsonNode actual, long unknownRows, long missingSlips, String... unitAmounts) {
        assertThat(actual.isObject()).as("quantity breakdown is present").isTrue();
        assertThat(actual.path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(actual.path("unknownUnitRows").asLong()).isEqualTo(unknownRows);
        assertThat(actual.path("missingDetailSlips").isIntegralNumber()).isTrue();
        assertThat(actual.path("missingDetailSlips").asLong()).isEqualTo(missingSlips);
        JsonNode quantities = actual.path("quantities");
        assertThat(quantities.isArray()).isTrue();
        assertThat(quantities.size()).isEqualTo(unitAmounts.length / 2);
        for (int i = 0; i < unitAmounts.length; i += 2) {
            jsonDecimal(jsonRow(quantities, "unit", unitAmounts[i]), "quantity", unitAmounts[i + 1]);
        }
    }

    private void excluded(JsonNode actual, String zeroQuantity, String unknownUnit) {
        assertThat(actual.isObject()).as("excluded amounts are present").isTrue();
        jsonDecimal(actual, "zeroQuantityAmount", zeroQuantity);
        jsonDecimal(actual, "unknownUnitAmount", unknownUnit);
    }

    private void unitAverage(JsonNode rows, String unit, String quantity, String amount, String average) {
        JsonNode row = jsonRow(rows, "unit", unit);
        jsonDecimal(row, "quantity", quantity);
        jsonDecimal(row, "amountWithQuantity", amount);
        if (average == null) jsonNull(row, "avgUnitPrice");
        else jsonDecimal(row, "avgUnitPrice", average);
    }

    private void unitMarginSide(JsonNode row, String side, String quantity, String amount, String average) {
        if (quantity == null) jsonNull(row, side + "Quantity");
        else jsonDecimal(row, side + "Quantity", quantity);
        if (amount == null) jsonNull(row, side + "AmountWithQuantity");
        else jsonDecimal(row, side + "AmountWithQuantity", amount);
        if (average == null) jsonNull(row, side + "AvgPrice");
        else jsonDecimal(row, side + "AvgPrice", average);
    }

    private long customer(String name) throws Exception {
        return insertId("INSERT INTO customers(name) VALUES (?) RETURNING id", name);
    }

    private long customerPurchase(Long customerId, String recordedName, String headerWeight, String amount) throws Exception {
        long slip = purchase(DAY, headerWeight, amount);
        execute("UPDATE slips SET customer_id=?,customer_name=? WHERE id=?", customerId, recordedName, slip);
        return slip;
    }

    private void copperPrice(LocalDate date, String price) throws Exception {
        execute("INSERT INTO copper_prices(price_date,price,source) VALUES (?,?,'数量回帰専用')", date, decimal(price));
    }

    private MockMvc api() {
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        return MockMvcBuilders.standaloneSetup(new StatisticsController(service, mock(PurchasePeriodSummaryService.class), mock(HomeSummaryService.class)))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private MockHttpServletRequestBuilder authorized(String path, String role) {
        return get(path).contextPath("/api").header("Authorization", "Bearer " + JWT.generateToken(7L, "数量検証", role, 1L));
    }

    private DashboardV2DTO dashboard() {
        return service.getDashboardV2(DAY, DAY);
    }

    private DashboardV2DTO.TopProduct product(DashboardV2DTO dashboard, String name) {
        return dashboard.getTopProducts().stream().filter(row -> name.equals(row.getProductName()))
                .findFirst().orElseThrow();
    }

    private DashboardV2DTO.CategoryBreakdown category(DashboardV2DTO dashboard, String name) {
        return dashboard.getCategoryBreakdown().stream().filter(row -> name.equals(row.getCategoryName()))
                .findFirst().orElseThrow();
    }

    private DashboardV2DTO.DailyTrend trend(DashboardV2DTO dashboard, LocalDate date) {
        String label = date.format(DateTimeFormatter.ofPattern("MM/dd"));
        return dashboard.getWeeklyTrend().stream().filter(row -> label.equals(row.getDate()))
                .findFirst().orElseThrow();
    }

    private QuantityBreakdownDTO reportBreakdown(Map<String, Object> row) {
        assertThat(row.get("quantityBreakdown")).isInstanceOf(QuantityBreakdownDTO.class);
        return (QuantityBreakdownDTO) row.get("quantityBreakdown");
    }

    private void breakdown(QuantityBreakdownDTO actual, long unknownRows, long missingSlips, String... unitAmounts) {
        assertThat(actual).as("quantityBreakdown is always present").isNotNull();
        assertThat(actual.getUnknownUnitRows()).as("unknown nonzero detail rows").isEqualTo(unknownRows);
        assertThat(actual.getMissingDetailSlips()).as("nonzero headers with no details").isEqualTo(missingSlips);
        assertThat(actual.getQuantities()).isNotNull();
        Map<String, BigDecimal> quantities = new LinkedHashMap<>();
        actual.getQuantities().forEach(row -> {
            assertThat(row.getUnit()).isNotBlank();
            assertThat(quantities.put(row.getUnit(), row.getQuantity())).as("one quantity per unit").isNull();
        });
        assertThat(quantities).hasSize(unitAmounts.length / 2);
        for (int i = 0; i < unitAmounts.length; i += 2) {
            assertThat(quantities.get(unitAmounts[i])).as("quantity for %s", unitAmounts[i])
                    .isNotNull().isEqualByComparingTo(unitAmounts[i + 1]);
        }
    }

    private long master(String name, String unit, String category) throws Exception {
        return insertId("INSERT INTO products(name,unit_price,unit,category) VALUES (?,100,?,?) RETURNING id",
                name, unit, category);
    }

    private long purchase(LocalDate day, String headerWeight, String amount) throws Exception {
        return slip(day.atTime(10, 0), "PURCHASE", "PRINTED", headerWeight, amount);
    }

    private long slip(LocalDateTime at, String type, String status, String headerWeight, String amount) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,slip_type,status,total_net_weight,total_amount,customer_name) "
                        + "VALUES (?,?,?,?,?,?,?) RETURNING id", ++slipNumber, at, type, status,
                decimal(headerWeight), decimal(amount), "数量回帰・顧客");
    }

    private void record(LocalDateTime at, String unit, String net, String amount) throws Exception {
        long slip = slip(at, "PURCHASE", "PRINTED", net, amount);
        item(slip, PRODUCT, CATEGORY, unit, "0", net, amount);
    }

    private void item(long slip, String name, String category, String unit, String gross, String net, String amount)
            throws Exception {
        item(slip, null, name, category, unit, gross, net, amount);
    }

    private void item(long slip, Long master, String name, String category, String unit, String gross, String net, String amount)
            throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,category,unit,gross_weight,net_weight,amount) "
                        + "VALUES (?,?,?,?,?,?,?,?,?)", slip, detailNumbers.merge(slip, 1, Integer::sum), master, name, category, unit,
                decimal(gross), decimal(net), decimal(amount));
    }

    private BigDecimal decimal(String number) {
        return number == null ? null : new BigDecimal(number);
    }

    private long insertId(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            try (ResultSet result = statement.executeQuery()) {
                result.next();
                session.clearCache();
                return result.getLong(1);
            }
        }
    }

    private void execute(String sql, Object... values) throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(sql)) {
            for (int i = 0; i < values.length; i++) statement.setObject(i + 1, values[i]);
            statement.executeUpdate();
            session.clearCache();
        }
    }
}
