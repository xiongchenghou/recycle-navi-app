package com.scrapmetalrecycling.integration;

import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.SalesRecordController;
import com.scrapmetalrecycling.mapper.SalesRecordMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.SalesRecordService;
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
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.test.util.ReflectionTestUtils;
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
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Real PostgreSQL 15/Flyway, mapper, service, controller and signed JWT tests.
 * Each fixture rolls back in this disposable DB; no full-context schedulers,
 * existing business DB or CSV implementation is involved. */
@Testcontainers(disabledWithoutDocker = true)
class SalesRecordQuantityIntegrationTest {
    private static final String PATH = "/api/sales-records";
    private static final String PRODUCT = "売鉄数量検証・品目Ａ";
    private static final String OTHER = "売鉄数量検証・品目Ｂ";
    private static final String CATEGORY = "記録時分類";
    private static final LocalDateTime AT = LocalDateTime.of(2026, 8, 15, 10, 0);
    private static final LocalDateTime EPOCH = LocalDateTime.of(2026, 9, 1, 0, 0);
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("sales-quantity-test-only-key-0123456789abcdef", 3_600_000L);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("sales_quantity_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private MockMvc mvc;
    private long buyer;
    private int slipNumber;
    private Map<Long, Integer> lineNumbers;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("sales-quantity", new JdbcTransactionFactory(), source));
        configuration.addMapper(SalesRecordMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void prepareRollbackFixture() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 940_000;
        lineNumbers = new LinkedHashMap<>();
        buyer = customer("売鉄数量検証・買主", true);
        SalesRecordService service = new SalesRecordService(session.getMapper(SalesRecordMapper.class));
        ReflectionTestUtils.setField(service, "judgmentEpochRaw", EPOCH.toString());
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new SalesRecordController(service))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    @AfterEach
    void rollback() {
        if (session != null) {
            session.rollback(true);
            session.close();
        }
    }

    @Test
    void allFourAggregatesUseSnapshotUnitsAndLineNumeratorsWithoutChangingLegacyMoney() throws Exception {
        long master = insertId("INSERT INTO products(name,unit_price,unit,category) VALUES (?,999,'台','現在分類') RETURNING id", PRODUCT);
        long slip = sale(AT, buyer, "旧控え名", "10", "999", "7777", "707");
        item(slip, PRODUCT, "kg", "10", "1000");
        item(slip, PRODUCT, " kg ", "-2", "-100");
        item(slip, PRODUCT, "本", "3", "1000");
        item(slip, PRODUCT, "kg", "0", "500");
        item(slip, PRODUCT, null, "5", "200");
        item(slip, PRODUCT, "　", "0", "70");
        item(slip, PRODUCT, "kg", null, "30");
        execute("UPDATE slip_items SET product_id=? WHERE slip_id=?", master, slip);
        execute("INSERT INTO cash_ledger_entries(entry_date,slip_id,slip_no,amount,payment_method) "
                + "SELECT '2026-08-15',id,slip_no,7777,'CASH' FROM slips WHERE id=?", slip);
        String before = financialState();

        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "13", "本", "3");
            groupsExactly(aggregate, "EXCLUSIVE");
            average(aggregate, "EXCLUSIVE", "kg", "13", "1100", "84.62");
            average(aggregate, "EXCLUSIVE", "本", "3", "1000", "333.33");
            excluded(aggregate, "EXCLUSIVE", "600", "0");
        }
        JsonNode summary = read("/summary");
        number(summary, "slipCount", "1");
        number(summary, "totalInclTax", "7777");
        number(summary, "taxAmount", "707");
        number(summary, "totalExclTax", "7070");
        number(summary, "netWeight", "999");
        number(summary, "rescuedCount", "0");
        JsonNode product = named(read("/by-product"), "productName", PRODUCT);
        number(product, "lineCount", "7");
        number(product, "netWeight", "16");
        number(product, "lineAmount", "2700");
        number(product, "avgUnitPrice", "168.75");
        assertThat(product.path("mixedTax").asBoolean()).isFalse();
        assertThat(product.path("category").asText()).isEqualTo(CATEGORY);
        JsonNode customer = customerRow(read("/by-customer"), buyer);
        number(customer, "totalInclTax", "7777");
        number(customer, "netWeight", "999");
        JsonNode rows = read("").path("list");
        assertThat(rows.size()).isEqualTo(7);
        assertThat(rows.get(0).path("recordedUnit").asText()).isEqualTo("kg");
        assertThat(rows.get(1).path("recordedUnit").asText()).isEqualTo("kg");
        // 単位が空の明細も「単位不明」にせず kg として出す（大王 2026-10-09: 単位は kg か 本 のみ）
        assertThat(rows.get(4).path("recordedUnit").asText()).isEqualTo("kg");
        assertThat(rows.get(0).path("customerName").asText()).isEqualTo("旧控え名");
        number(rows.get(0), "unitPrice", "123");
        number(rows.get(0), "amount", "1000");
        assertThat(financialState()).as("all analysis reads preserve raw financial rows").isEqualTo(before);
    }

    @Test
    void theSameUnitHasSeparateInclusiveAndExclusiveAveragesIncludingRescuedPurchases() throws Exception {
        long modern = sale(AT, buyer, "買主", "10", "2", "220", "20");
        item(modern, PRODUCT, "kg", "2", "200");
        long legacySale = sale(AT, buyer, "買主", null, "1", "110", "10");
        item(legacySale, PRODUCT, "kg", "1", "110");
        long rescued = slip(AT, buyer, "買主", "PURCHASE", "PRINTED", false, "10", "3", "330", "30");
        item(rescued, PRODUCT, "kg", "3", "330");
        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "6");
            groupsExactly(aggregate, "EXCLUSIVE", "INCLUSIVE");
            average(aggregate, "EXCLUSIVE", "kg", "2", "200", "100");
            average(aggregate, "INCLUSIVE", "kg", "4", "440", "110");
            excluded(aggregate, "EXCLUSIVE", "0", "0");
            excluded(aggregate, "INCLUSIVE", "0", "0");
        }
        JsonNode summary = read("/summary");
        number(summary, "totalInclTax", "660");
        number(summary, "taxAmount", "60");
        number(summary, "totalExclTax", "600");
        number(summary, "slipCount", "3");
        number(summary, "rescuedCount", "1");
        JsonNode product = read("/by-product").get(0);
        number(product, "lineAmount", "640");
        number(product, "avgUnitPrice", "106.67");
        assertThat(product.path("mixedTax").asBoolean()).isTrue();
    }

    @Test
    void newTaxGroupsDoNotTrustTheLegacyMixedTaxFlagWhenBothRatesAreNonNull() throws Exception {
        long modern = sale(AT, buyer, "買主", "10", "1", "110", "10");
        item(modern, PRODUCT, "kg", "1", "100");
        long rescued = slip(AT, buyer, "買主", "PURCHASE", "PRINTED", false, "10", "1", "110", "10");
        item(rescued, PRODUCT, "kg", "1", "110");
        JsonNode product = read("/by-product").get(0);
        assertThat(product.path("mixedTax").asBoolean()).as("legacy field remains based on tax_rate NULL only").isFalse();
        number(product, "avgUnitPrice", "105");
        for (JsonNode aggregate : aggregates()) {
            groupsExactly(aggregate, "EXCLUSIVE", "INCLUSIVE");
            average(aggregate, "EXCLUSIVE", "kg", "1", "100", "100");
            average(aggregate, "INCLUSIVE", "kg", "1", "110", "110");
        }
    }

    static Stream<Arguments> taxBases() {
        return Stream.of(Arguments.of("SALE", "10", "EXCLUSIVE"), Arguments.of("SALE", "8", "EXCLUSIVE"),
                Arguments.of("SALE", "0", "EXCLUSIVE"), Arguments.of("SALE", null, "INCLUSIVE"),
                Arguments.of("PURCHASE", "10", "INCLUSIVE"), Arguments.of("PURCHASE", null, "INCLUSIVE"),
                Arguments.of(null, "10", "INCLUSIVE"));
    }

    @Test
    void excludedAmountsStayWithinTheirOwnTaxBasisAndNeverEnterUnitAverages() throws Exception {
        long modern = sale(AT, buyer, "買主", "10", "3", "999", "99");
        item(modern, PRODUCT, "kg", "2", "200");
        item(modern, PRODUCT, null, "0", "50");
        item(modern, PRODUCT, null, "1", "30");
        long rescued = slip(AT, buyer, "買主", "PURCHASE", "PRINTED", false, "10", "5", "888", "88");
        item(rescued, PRODUCT, "kg", "3", "330");
        item(rescued, PRODUCT, "kg", "0", "70");
        item(rescued, PRODUCT, "　", "2", "40");
        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "8");
            groupsExactly(aggregate, "EXCLUSIVE", "INCLUSIVE");
            average(aggregate, "EXCLUSIVE", "kg", "3", "230", "76.67");
            average(aggregate, "INCLUSIVE", "kg", "5", "370", "74");
            excluded(aggregate, "EXCLUSIVE", "50", "0");
            excluded(aggregate, "INCLUSIVE", "70", "0");
        }
        JsonNode product = read("/by-product").get(0);
        number(product, "lineAmount", "720");
        number(product, "netWeight", "8");
        number(product, "avgUnitPrice", "90");
        assertThat(product.path("mixedTax").asBoolean()).isFalse();
        number(read("/summary"), "totalInclTax", "1887");
    }

    @ParameterizedTest(name = "{0}, stored tax rate {1} keeps {2} line amounts")
    @MethodSource("taxBases")
    void taxBasisComesFromStoredTypeAndRateWithoutRecalculatingLineOrHeaderAmounts(String type, String rate, String basis) throws Exception {
        long slip = slip(AT, buyer, "控え名", type, "PRINTED", "SALE".equals(type), rate, "3", "9999", "999");
        item(slip, PRODUCT, "kg", "3", "1000");
        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "3");
            groupsExactly(aggregate, basis);
            average(aggregate, basis, "kg", "3", "1000", "333.33");
            excluded(aggregate, basis, "0", "0");
        }
        JsonNode row = read("").path("list").get(0);
        assertThat(row.path("explicitSale").asBoolean()).isEqualTo("SALE".equals(type));
        if (rate == null) missing(row, "taxRate");
        else number(row, "taxRate", rate);
        number(row, "amount", "1000");
        number(row, "unitPrice", "123");
        number(read("/summary"), "totalInclTax", "9999");
        number(read("/summary"), "totalExclTax", "9000");
    }

    @Test
    void whitespaceUnitsAndZeroQuantityAmountsRemainDisjointWithoutMasterFallback() throws Exception {
        long slip = sale(AT, buyer, "買主", "10", "99", "9999", "0");
        item(slip, PRODUCT, null, "1", "10");
        item(slip, PRODUCT, "", "1", "20");
        item(slip, PRODUCT, " \t\n\r\f\u000b　", "1", "30");
        item(slip, PRODUCT, "\tkg\n", "1", "40");
        item(slip, PRODUCT, "　kg　", "1", "50");
        item(slip, PRODUCT, null, "0", "60");
        item(slip, PRODUCT, "　", null, "70");
        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "5");
            average(aggregate, "EXCLUSIVE", "kg", "5", "150", "30");
            excluded(aggregate, "EXCLUSIVE", "130", "0");
        }
        JsonNode product = read("/by-product").get(0);
        number(product, "lineAmount", "280");
        number(product, "lineCount", "7");
        number(product, "netWeight", "5");
    }

    @Test
    void nonpositiveNetTotalsHaveNullAveragesAndKnownZeroUnitsRemainPresent() throws Exception {
        long slip = sale(AT, buyer, "買主", "10", "99", "9999", "0");
        item(slip, PRODUCT, "kg", "2", "100");
        item(slip, PRODUCT, "kg", "-2", "50");
        item(slip, PRODUCT, "本", "-3", "-300");
        item(slip, PRODUCT, "台", "0", "20");
        item(slip, PRODUCT, "枚", "8", "1");
        execute("UPDATE slip_items SET gross_weight=90 WHERE slip_id=? AND unit='台'", slip);
        for (JsonNode aggregate : aggregates()) {
            quantities(aggregate, 0, 0, "kg", "0", "本", "-3", "台", "0", "枚", "8");
            average(aggregate, "EXCLUSIVE", "kg", "0", "150", null);
            average(aggregate, "EXCLUSIVE", "本", "-3", "-300", null);
            average(aggregate, "EXCLUSIVE", "台", "0", "0", null);
            average(aggregate, "EXCLUSIVE", "枚", "8", "1", "0.13");
            excluded(aggregate, "EXCLUSIVE", "20", "0");
        }
        number(read("/by-product").get(0), "avgUnitPrice", "-25.80");
    }

    @Test
    void missingHeadersAndNullProductDetailsHaveDifferentScopesWithoutInventedAmounts() throws Exception {
        sale(AT, buyer, "買主", "10", "99", "9900", "0");
        sale(AT, buyer, "買主", null, "0", "500", "0");
        sale(AT, buyer, "買主", "10", null, "600", "0");
        long zero = sale(AT, buyer, "買主", "10", "9", "900", "0");
        item(zero, PRODUCT, "kg", "0", "50");
        long unnamed = sale(AT, buyer, "買主", "10", "2", "200", "0");
        item(unnamed, null, "本", "2", "200");
        long unknown = sale(AT, buyer, "買主", "10", "1", "100", "0");
        item(unknown, PRODUCT, null, "1", "100");
        for (JsonNode aggregate : List.of(read("/summary"), read("/by-customer").get(0), monthlyPoint(2025, 2026, 8))) {
            quantities(aggregate, 0, 1, "kg", "1", "本", "2");
            average(aggregate, "EXCLUSIVE", "kg", "1", "100", "100");
            average(aggregate, "EXCLUSIVE", "本", "2", "200", "100");
            excluded(aggregate, "EXCLUSIVE", "50", "0");
            // Header-only slips may retain an empty tax-basis group. They must
            // never contribute a header amount to line exclusions or averages.
            for (JsonNode group : aggregate.path("taxBasisGroups")) {
                if ("INCLUSIVE".equals(group.path("taxBasis").asText())) {
                    assertThat(group.path("unitAverages").isArray()).isTrue();
                    assertThat(group.path("unitAverages").isEmpty()).isTrue();
                    excludedValues(group.path("excludedAmounts"), "0", "0");
                }
            }
        }
        number(read("/summary"), "slipCount", "6");
        number(read("/summary"), "totalInclTax", "12200");
        number(read("/summary"), "netWeight", "111");
        JsonNode products = read("/by-product");
        assertThat(products.size()).isEqualTo(2);
        JsonNode named = named(products, "productName", PRODUCT);
        quantities(named, 0, 0, "kg", "1");
        number(named, "lineCount", "2");
        quantities(named(products, "productName", null), 0, 0, "本", "2");
        assertThat(read("").path("list").size()).isEqualTo(3);
    }

    @Test
    void emptyPeriodsReturnEmptyTaxGroupsAndTwelveExplicitZeroMonths() throws Exception {
        JsonNode summary = read("/summary");
        quantities(summary, 0, 0);
        groupsExactly(summary);
        number(summary, "slipCount", "0");
        number(summary, "totalInclTax", "0");
        number(summary, "totalExclTax", "0");
        assertThat(read("/by-customer").isEmpty()).isTrue();
        assertThat(read("/by-product").isEmpty()).isTrue();
        JsonNode monthly = response(request("/monthly", "ADMIN").param("fiscalYear", "2025"));
        assertThat(monthly.size()).isEqualTo(12);
        for (JsonNode point : monthly) {
            quantities(point, 0, 0);
            groupsExactly(point);
            number(point, "slipCount", "0");
            number(point, "totalInclTax", "0");
        }
        JsonNode page = read("");
        assertThat(page.path("list").isEmpty()).isTrue();
        number(page, "total", "0");
        number(page, "totalPages", "0");
    }

    static Stream<Arguments> saleScope() {
        return Stream.of(
                Arguments.of(-1, "PURCHASE", "SAVED", false, true, true),
                Arguments.of(-1, "PURCHASE", null, false, true, true),
                Arguments.of(-1, "PURCHASE", "PRINTED", false, false, false),
                Arguments.of(0, "PURCHASE", "PRINTED", false, true, false),
                Arguments.of(1, "PURCHASE", "PRINTED", false, true, false),
                Arguments.of(1, "SALE", "PRINTED", false, false, false),
                Arguments.of(1, "SALE", "SAVED", true, false, true),
                Arguments.of(-1, "SALE", "VOID", true, true, false),
                Arguments.of(-1, "SALE", "PRINTED", false, true, true),
                Arguments.of(1, "SALE", null, true, false, true));
    }

    @ParameterizedTest(name = "epoch offset {0}: {1}/{2}, confirmed={3}, partner={4}, included={5}")
    @MethodSource("saleScope")
    void everyReadUsesTheOriginalSalesAndHistoricalRescuePredicate(int offset, String type, String state,
                                                                  boolean confirmed, boolean partner, boolean included) throws Exception {
        LocalDateTime at = EPOCH.plusNanos(offset * 1000L);
        long customer = customer("母数検証", partner);
        long slip = slip(at, customer, "母数検証", type, state, confirmed, "10", "2", "220", "20");
        item(slip, PRODUCT, "kg", "2", "200");
        int year = at.getYear(), month = at.getMonthValue(), fiscalYear = month >= 9 ? year : year - 1;
        JsonNode summary = read("/summary", year, month);
        if (included) {
            quantities(summary, 0, 0, "kg", "2");
            groupsExactly(summary, "SALE".equals(type) ? "EXCLUSIVE" : "INCLUSIVE");
            quantities(read("/by-customer", year, month).get(0), 0, 0, "kg", "2");
            quantities(read("/by-product", year, month).get(0), 0, 0, "kg", "2");
            quantities(monthlyPoint(fiscalYear, year, month), 0, 0, "kg", "2");
            JsonNode row = read("", year, month).path("list").get(0);
            assertThat(row.path("slipId").asLong()).isEqualTo(slip);
            assertThat(row.path("explicitSale").asBoolean()).isEqualTo("SALE".equals(type));
            number(summary, "slipCount", "1");
            number(summary, "rescuedCount", "SALE".equals(type) ? "0" : "1");
        } else {
            quantities(summary, 0, 0);
            groupsExactly(summary);
            number(summary, "slipCount", "0");
            assertThat(read("/by-customer", year, month).isEmpty()).isTrue();
            assertThat(read("/by-product", year, month).isEmpty()).isTrue();
            quantities(monthlyPoint(fiscalYear, year, month), 0, 0);
            assertThat(read("", year, month).path("list").isEmpty()).isTrue();
        }
    }

    @Test
    void customerGroupingKeepsDistinctIdsAndCombinesAllNullIdsAsTheLegacyQueryDoes() throws Exception {
        long secondBuyer = customer("同じ現在名", false);
        execute("UPDATE customers SET name='同じ現在名' WHERE id=?", buyer);
        long first = sale(AT, buyer, "昔の控え名", "10", "1", "110", "10");
        item(first, PRODUCT, "kg", "1", "100");
        long renamed = sale(AT.plusDays(1), buyer, "別の控え名", "10", "2", "220", "20");
        item(renamed, PRODUCT, "kg", "2", "200");
        long second = sale(AT, secondBuyer, "同じ現在名", "10", "3", "990", "90");
        item(second, PRODUCT, "本", "3", "900");
        long anonymousA = sale(AT, null, "A anonymous", "10", "1", "55", "5");
        item(anonymousA, PRODUCT, "kg", "1", "50");
        long anonymousZ = sale(AT, null, "Z anonymous", "10", "2", "132", "12");
        item(anonymousZ, PRODUCT, "本", "2", "120");
        long anonymousNull = sale(AT, null, null, "10", "1", "77", "7");
        item(anonymousNull, PRODUCT, "台", "1", "70");

        JsonNode rows = read("/by-customer");
        assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("customerId").asLong()).isEqualTo(secondBuyer);
        assertThat(rows.get(1).path("customerId").asLong()).isEqualTo(buyer);
        JsonNode firstRow = customerRow(rows, buyer);
        assertThat(firstRow.path("customerName").asText()).isEqualTo("同じ現在名");
        quantities(firstRow, 0, 0, "kg", "3");
        average(firstRow, "EXCLUSIVE", "kg", "3", "300", "100");
        number(firstRow, "slipCount", "2");
        number(firstRow, "totalInclTax", "330");
        assertThat(firstRow.path("lastDate").asText()).isEqualTo("2026-08-16T10:00:00");
        quantities(customerRow(rows, secondBuyer), 0, 0, "本", "3");
        JsonNode anonymous = customerRow(rows, null);
        assertThat(anonymous.path("customerName").asText()).isEqualTo("Z anonymous");
        quantities(anonymous, 0, 0, "kg", "1", "本", "2", "台", "1");
        number(anonymous, "slipCount", "3");
        number(anonymous, "totalInclTax", "264");
        average(anonymous, "EXCLUSIVE", "kg", "1", "50", "50");
        average(anonymous, "EXCLUSIVE", "本", "2", "120", "60");
        average(anonymous, "EXCLUSIVE", "台", "1", "70", "70");
        JsonNode list = read("").path("list");
        assertThat(slipRow(list, first).path("customerName").asText()).isEqualTo("昔の控え名");
    }

    @Test
    void productRankingStillUsesOldNetWeightAndKeepsNullNamesAndSnapshotCategoryMaximum() throws Exception {
        long slip = sale(AT, buyer, "買主", "10", "26", "9999", "0");
        item(slip, PRODUCT, "kg", "2", "100");
        item(slip, PRODUCT, "本", "3", "900");
        item(slip, OTHER, "kg", "20", "20");
        item(slip, null, "枚", "1", "500");
        execute("UPDATE slip_items SET category=CASE WHEN line_no=1 THEN 'Ｂ分類' ELSE 'Ａ分類' END WHERE slip_id=?", slip);
        JsonNode rows = read("/by-product");
        assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("productName").asText()).isEqualTo(OTHER);
        assertThat(rows.get(1).path("productName").asText()).isEqualTo(PRODUCT);
        missing(rows.get(2), "productName");
        JsonNode product = named(rows, "productName", PRODUCT);
        assertThat(product.path("category").asText()).isEqualTo("Ｂ分類");
        number(product, "netWeight", "5");
        number(product, "lineAmount", "1000");
        number(product, "lineCount", "2");
        number(product, "avgUnitPrice", "200");
        quantities(product, 0, 0, "kg", "2", "本", "3");
        average(product, "EXCLUSIVE", "kg", "2", "100", "50");
        average(product, "EXCLUSIVE", "本", "3", "900", "300");
        quantities(named(rows, "productName", null), 0, 0, "枚", "1");
    }

    @Test
    void monthRangeIsHalfOpenAndExplicitYearMonthStillOverridesFiscalYear() throws Exception {
        LocalDateTime from = LocalDateTime.of(2026, 8, 1, 0, 0);
        LocalDateTime to = from.plusMonths(1);
        LocalDateTime[] dates = {from.minusNanos(1000), from, to.minusNanos(1000), to};
        for (int i = 0; i < dates.length; i++) {
            String q = Integer.toString(i + 1);
            long slip = sale(dates[i], buyer, "買主", "10", q, Integer.toString((i + 1) * 110), Integer.toString((i + 1) * 10));
            item(slip, PRODUCT, "kg", q, Integer.toString((i + 1) * 100));
        }
        for (JsonNode aggregate : aggregates()) quantities(aggregate, 0, 0, "kg", "5");
        JsonNode summary = response(periodRequest("/summary", "ADMIN", 2026, 8).param("fiscalYear", "2026"));
        quantities(summary, 0, 0, "kg", "5");
        number(summary, "slipCount", "2");
        number(summary, "totalInclTax", "550");
        JsonNode rows = read("").path("list");
        assertThat(rows.size()).isEqualTo(2);
        assertThat(rows.get(0).path("transactionDate").asText()).isEqualTo("2026-08-31T23:59:59.999999");
        assertThat(rows.get(1).path("transactionDate").asText()).isEqualTo("2026-08-01T00:00:00");
    }

    @Test
    void monthlyFollowsSeptemberFiscalYearAndFillsAllTenEmptyMonths() throws Exception {
        long first = sale(EPOCH, buyer, "買主", "10", "2", "220", "20");
        item(first, PRODUCT, "kg", "2", "200");
        long last = sale(LocalDateTime.of(2027, 8, 31, 23, 59, 59), buyer, "買主", null, "5", "55", "5");
        item(last, PRODUCT, null, "5", "55");
        for (LocalDateTime outside : List.of(EPOCH.minusNanos(1000), EPOCH.plusYears(1))) {
            long slip = sale(outside, buyer, "買主", "10", "99", "9900", "0");
            item(slip, PRODUCT, "台", "99", "9900");
        }
        JsonNode points = response(request("/monthly", "ADMIN").param("fiscalYear", "2026"));
        assertThat(points.size()).isEqualTo(12);
        for (int i = 0; i < 12; i++) {
            JsonNode point = points.get(i);
            LocalDateTime month = EPOCH.plusMonths(i);
            number(point, "year", Integer.toString(month.getYear()));
            number(point, "month", Integer.toString(month.getMonthValue()));
            number(point, "fiscalIndex", Integer.toString(i));
            if (i == 0) {
                quantities(point, 0, 0, "kg", "2");
                groupsExactly(point, "EXCLUSIVE");
                average(point, "EXCLUSIVE", "kg", "2", "200", "100");
                number(point, "totalInclTax", "220");
            } else if (i == 11) {
                quantities(point, 0, 0, "kg", "5");
                groupsExactly(point, "INCLUSIVE");
                average(point, "INCLUSIVE", "kg", "5", "55", "11");
                excluded(point, "INCLUSIVE", "0", "0");
                number(point, "totalInclTax", "55");
            } else {
                quantities(point, 0, 0);
                groupsExactly(point);
                number(point, "slipCount", "0");
                number(point, "totalInclTax", "0");
            }
        }
    }

    @Test
    void listPaginationSortAndFiltersDoNotChangeGlobalStatisticsOrOldPageFields() throws Exception {
        long otherBuyer = customer("別の買主", false);
        long first = sale(AT, buyer, "買主", "10", "3", "1100", "100");
        item(first, PRODUCT, "kg", "1", "100");
        item(first, OTHER, "本", "2", "200");
        long second = sale(AT, buyer, "買主", "10", "7", "2200", "200");
        item(second, PRODUCT, "kg", "3", "300");
        item(second, PRODUCT, "kg", "4", "400");
        long older = sale(AT.minusDays(1), otherBuyer, "別の買主", "10", "5", "3300", "300");
        item(older, PRODUCT, "kg", "5", "500");
        JsonNode before = read("/summary");
        JsonNode firstPage = response(periodRequest("", "ADMIN", 2026, 8).param("size", "2").param("page", "0"));
        number(firstPage, "total", "5");
        number(firstPage, "page", "0");
        number(firstPage, "size", "2");
        number(firstPage, "totalPages", "3");
        assertThat(firstPage.path("list").get(0).path("slipId").asLong()).isEqualTo(second);
        number(firstPage.path("list").get(0), "lineNo", "1");
        number(firstPage.path("list").get(1), "lineNo", "2");
        JsonNode next = response(periodRequest("", "ADMIN", 2026, 8).param("size", "2").param("page", "1"));
        assertThat(next.path("list").get(0).path("slipId").asLong()).isEqualTo(first);
        assertThat(next.path("list").get(1).path("recordedUnit").asText()).isEqualTo("本");
        JsonNode last = response(periodRequest("", "ADMIN", 2026, 8).param("size", "2").param("page", "2"));
        assertThat(last.path("list").size()).isEqualTo(1);
        assertThat(last.path("list").get(0).path("slipId").asLong()).isEqualTo(older);
        JsonNode filtered = response(periodRequest("", "ADMIN", 2026, 8).param("customerId", Long.toString(buyer))
                .param("productName", " " + PRODUCT + " "));
        number(filtered, "total", "3");
        assertThat(filtered.path("list").size()).isEqualTo(3);
        for (JsonNode row : filtered.path("list")) {
            assertThat(row.path("customerId").asLong()).isEqualTo(buyer);
            assertThat(row.path("productName").asText()).isEqualTo(PRODUCT);
        }
        JsonNode small = response(periodRequest("", "ADMIN", 2026, 8).param("size", "0").param("page", "-2"));
        number(small, "size", "1");
        number(small, "page", "-2");
        assertThat(small.path("list").get(0).path("slipId").asLong()).isEqualTo(second);
        JsonNode large = response(periodRequest("", "ADMIN", 2026, 8).param("size", "1000"));
        number(large, "size", "500");
        number(large, "totalPages", "1");
        assertThat(read("/summary")).isEqualTo(before);
        number(before, "slipCount", "3");
        number(before, "totalInclTax", "6600");
        quantities(before, 0, 0, "kg", "13", "本", "2");
    }

    @ParameterizedTest(name = "ADMIN/OPERATOR/anonymous authorization for {0}")
    @ValueSource(strings = {"", "/summary", "/by-customer", "/by-product", "/monthly"})
    void allModifiedEndpointsKeepAdminAuthorizationWithRealJwt(String suffix) throws Exception {
        long slip = sale(AT, buyer, "買主", "10", "1", "110", "10");
        item(slip, PRODUCT, "kg", "1", "100");
        for (String role : List.of("ADMIN", "OPERATOR")) {
            var call = periodRequest(suffix, role, 2026, 8).param("fiscalYear", "2025");
            mvc.perform(call).andExpect(role.equals("ADMIN") ? status().isOk() : status().isForbidden());
        }
        mvc.perform(periodRequest(suffix, null, 2026, 8).param("fiscalYear", "2025")).andExpect(status().isUnauthorized());
        mvc.perform(periodRequest(suffix, null, 2026, 8).param("fiscalYear", "2025")
                .header("Authorization", "Bearer forged")).andExpect(status().isUnauthorized());
    }

    private List<JsonNode> aggregates() throws Exception {
        return List.of(read("/summary"), customerRow(read("/by-customer"), buyer),
                named(read("/by-product"), "productName", PRODUCT), monthlyPoint(2025, 2026, 8));
    }

    private JsonNode monthlyPoint(int fiscalYear, int year, int month) throws Exception {
        JsonNode rows = response(request("/monthly", "ADMIN").param("fiscalYear", Integer.toString(fiscalYear)));
        for (JsonNode row : rows) if (row.path("year").asInt() == year && row.path("month").asInt() == month) return row;
        throw new AssertionError("Missing month " + year + "-" + month);
    }

    private JsonNode read(String suffix) throws Exception {
        return read(suffix, 2026, 8);
    }

    private JsonNode read(String suffix, int year, int month) throws Exception {
        return response(periodRequest(suffix, "ADMIN", year, month));
    }

    private JsonNode response(MockHttpServletRequestBuilder request) throws Exception {
        return JSON.readTree(mvc.perform(request).andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    private MockHttpServletRequestBuilder request(String suffix, String role) {
        MockHttpServletRequestBuilder request = get(PATH + suffix).contextPath("/api");
        if (role != null) request.header("Authorization", "Bearer " + JWT.generateToken(7L, "売鉄数量試験", role, 1L));
        return request;
    }

    private MockHttpServletRequestBuilder periodRequest(String suffix, String role, int year, int month) {
        return request(suffix, role).param("year", Integer.toString(year)).param("month", Integer.toString(month));
    }

    private JsonNode named(JsonNode rows, String field, String value) {
        assertThat(rows.isArray()).isTrue();
        for (JsonNode row : rows) {
            String actual = row.path(field).isTextual() ? row.path(field).asText() : null;
            if (Objects.equals(actual, value)) return row;
        }
        throw new AssertionError("Missing " + field + "=" + value + " in " + rows);
    }

    private JsonNode customerRow(JsonNode rows, Long id) {
        for (JsonNode row : rows) {
            Long actual = row.path("customerId").isNumber() ? row.path("customerId").asLong() : null;
            if (Objects.equals(actual, id)) return row;
        }
        throw new AssertionError("Missing customer " + id);
    }

    private JsonNode slipRow(JsonNode rows, long id) {
        for (JsonNode row : rows) if (row.path("slipId").asLong() == id) return row;
        throw new AssertionError("Missing slip " + id);
    }

    private JsonNode group(JsonNode owner, String basis) {
        return named(owner.path("taxBasisGroups"), "taxBasis", basis);
    }

    private void groupsExactly(JsonNode owner, String... bases) {
        JsonNode groups = owner.path("taxBasisGroups");
        assertThat(groups.isArray()).isTrue();
        List<String> actual = new ArrayList<>();
        groups.forEach(group -> actual.add(group.path("taxBasis").asText()));
        assertThat(actual).containsExactlyInAnyOrder(bases);
    }

    private void quantities(JsonNode owner, long unknown, long missing, String... units) {
        JsonNode breakdown = owner.path("quantityBreakdown");
        assertThat(breakdown.isObject()).isTrue();
        assertThat(breakdown.path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(breakdown.path("unknownUnitRows").asLong()).isEqualTo(unknown);
        assertThat(breakdown.path("missingDetailSlips").isIntegralNumber()).isTrue();
        assertThat(breakdown.path("missingDetailSlips").asLong()).isEqualTo(missing);
        JsonNode rows = breakdown.path("quantities");
        assertThat(rows.isArray()).isTrue();
        assertThat(rows.size()).isEqualTo(units.length / 2);
        for (int i = 0; i < units.length; i += 2) number(named(rows, "unit", units[i]), "quantity", units[i + 1]);
    }

    private void average(JsonNode owner, String basis, String unit, String quantity, String amount, String average) {
        JsonNode row = named(group(owner, basis).path("unitAverages"), "unit", unit);
        number(row, "quantity", quantity);
        number(row, "amountWithQuantity", amount);
        if (average == null) missing(row, "avgUnitPrice");
        else number(row, "avgUnitPrice", average);
    }

    private void excluded(JsonNode owner, String basis, String zero, String unknown) {
        excludedValues(group(owner, basis).path("excludedAmounts"), zero, unknown);
    }

    private void excludedValues(JsonNode actual, String zero, String unknown) {
        assertThat(actual.isObject()).isTrue();
        number(actual, "zeroQuantityAmount", zero);
        number(actual, "unknownUnitAmount", unknown);
    }

    private void number(JsonNode row, String field, String value) {
        assertThat(row.path(field).isNumber()).as("%s is numeric", field).isTrue();
        assertThat(row.path(field).decimalValue()).as(field).isEqualByComparingTo(value);
    }

    private void missing(JsonNode row, String field) {
        assertThat(row.path(field).isMissingNode() || row.path(field).isNull()).as("%s is null or omitted", field).isTrue();
    }

    private long customer(String name, boolean partner) throws Exception {
        return insertId("INSERT INTO customers(name,is_sales_partner) VALUES (?,?) RETURNING id", name, partner);
    }

    private long sale(LocalDateTime at, Long customer, String name, String rate, String headerWeight, String amount, String tax) throws Exception {
        return slip(at, customer, name, "SALE", "PRINTED", true, rate, headerWeight, amount, tax);
    }

    private long slip(LocalDateTime at, Long customer, String name, String type, String state, boolean confirmed,
                      String rate, String headerWeight, String amount, String tax) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,slip_type,status,sale_confirmed_at,"
                        + "tax_rate,total_net_weight,total_amount,tax_amount) VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id",
                ++slipNumber, at, customer, name, type, state, confirmed ? at : null,
                decimal(rate), decimal(headerWeight), decimal(amount), decimal(tax));
    }

    private void item(long slip, String product, String unit, String net, String amount) throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_name,category,unit,gross_weight,net_weight,unit_price,amount) "
                        + "VALUES (?,?,?,?,?,0,?,123,?)", slip, lineNumbers.merge(slip, 1, Integer::sum), product, CATEGORY, unit,
                decimal(net), decimal(amount));
    }

    private BigDecimal decimal(String value) {
        return value == null ? null : new BigDecimal(value);
    }

    private String financialState() throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement("SELECT jsonb_build_object("
                + "'slips',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM slips s),"
                + "'items',(SELECT jsonb_agg(to_jsonb(si) ORDER BY id) FROM slip_items si),"
                + "'ledger',(SELECT jsonb_agg(to_jsonb(cle) ORDER BY id) FROM cash_ledger_entries cle))::text");
             ResultSet result = statement.executeQuery()) {
            result.next();
            return result.getString(1);
        }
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
