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
import com.scrapmetalrecycling.controller.PurchaseMatrixController;
import com.scrapmetalrecycling.mapper.PurchaseMatrixMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.PurchaseMatrixService;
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

/** Real PostgreSQL/Flyway, MyBatis, service and signed-JWT HTTP regression tests.
 * Fixtures live only in this disposable container and roll back per test. The
 * unrelated warning collaborator is mocked; no Spring schedulers are started. */
@Testcontainers(disabledWithoutDocker = true)
class PurchaseMatrixQuantityIntegrationTest {
    private static final LocalDate DAY = LocalDate.of(2026, 9, 16);
    private static final String PATH = "/api/purchase-matrix";
    private static final String PRODUCT = "数量回帰・品目Ａ";
    private static final String OTHER = "数量回帰・品目Ｂ";
    private static final String CATEGORY = "数量回帰・鉄類";
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("matrix-quantity-test-secret-0123456789abcdef", 3_600_000L);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("matrix_quantity_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private MockMvc mvc;
    private int slipNumber;
    private Map<Long, Integer> lineNumbers;

    @BeforeAll
    static void migrate() throws Exception {
        DataSource source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("matrix-quantity", new JdbcTransactionFactory(), source));
        configuration.addMapper(PurchaseMatrixMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void prepareRollbackFixture() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 920_000;
        lineNumbers = new LinkedHashMap<>();
        PurchaseMatrixService service = new PurchaseMatrixService(session.getMapper(PurchaseMatrixMapper.class),
                mock(CashManagementService.class));
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new PurchaseMatrixController(service))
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
    void allFiveLevelsRecomputeWeightedAveragesAndKeepLegacyRanksCountsAndFinancialRows() throws Exception {
        long first = purchase(DAY, "CASH");
        item(first, PRODUCT, CATEGORY, "kg", "1", "100");
        item(first, PRODUCT, CATEGORY, "kg", "9", "2700");
        item(first, OTHER, CATEGORY, "kg", "30", "1500");
        long second = purchase(DAY.plusDays(1), "TRANSFER");
        item(second, PRODUCT, CATEGORY, "kg", "10", "1200");
        String before = databaseState();

        JsonNode matrix = matrix(DAY, DAY.plusDays(1), "day");
        assertThat(strings(matrix.path("products"))).containsExactly(PRODUCT, OTHER);
        JsonNode firstRow = bucket(matrix, DAY.toString());
        JsonNode cell = firstRow.path("cells").path(PRODUCT);
        quantities(cell, 0, "kg", "10");
        average(cell, "kg", "10", "2800", "280");
        number(cell, "weight", "10");
        number(cell, "amount", "2800");
        number(cell, "count", "2");
        number(cell, "avgUnitPrice", "280");
        quantities(firstRow, 0, "kg", "40");
        average(firstRow, "kg", "40", "4300", "107.50");
        number(firstRow, "totalCount", "3");
        number(firstRow, "avgUnitPrice", "107.50");
        JsonNode categoryCell = firstRow.path("categoryCells").path(CATEGORY);
        quantities(categoryCell, 0, "kg", "40");
        average(categoryCell, "kg", "40", "4300", "107.50");
        number(categoryCell, "weight", "40");
        number(categoryCell, "amount", "4300");
        number(categoryCell, "count", "3");
        JsonNode product = product(matrix, PRODUCT);
        quantities(product, 0, "kg", "20");
        average(product, "kg", "20", "4000", "200");
        number(product, "totalAmount", "4000");
        number(product, "avgUnitPrice", "200");
        assertThat(product.path("unitPriceEligible").asBoolean()).isTrue();
        assertThat(product.path("unit").asText()).isEqualTo("kg");
        JsonNode category = category(matrix, CATEGORY);
        JsonNode grand = matrix.path("grand");
        for (JsonNode aggregate : List.of(category, grand)) {
            quantities(aggregate, 0, "kg", "50");
            average(aggregate, "kg", "50", "5500", "110");
            number(aggregate, "totalWeight", "50");
            number(aggregate, "totalAmount", "5500");
            number(aggregate, "totalCount", "4");
            number(aggregate, "avgUnitPrice", "110");
            excluded(aggregate, "0", "0");
        }
        assertThat(strings(category.path("products"))).containsExactly(PRODUCT, OTHER);
        for (JsonNode aggregate : List.of(product, grand)) {
            breakdown(aggregate.path("previousQuantityBreakdown"), 0, 0);
            assertThat(aggregate.path("previousUnitAverages").isArray()).isTrue();
            assertThat(aggregate.path("previousUnitAverages").isEmpty()).isTrue();
            excludedValues(aggregate.path("previousExcludedAmounts"), "0", "0");
            missing(aggregate, "prevPeriodDeltaPct");
            missing(aggregate, "prevPeriodUnitPriceDeltaPct");
        }
        read("/suppliers", DAY, DAY.plusDays(1));
        read("/breakdown", DAY, DAY.plusDays(1));
        cell(DAY, DAY.plusDays(1), PRODUCT);
        assertThat(databaseState()).as("reads do not alter slips, details or financial ledger rows").isEqualTo(before);
    }

    @Test
    void mixedUnitsUseSnapshotsAndKeepZeroFeesAndUnknownAmountsDisjointAtEveryLevel() throws Exception {
        long master = insertId("INSERT INTO products(name,unit_price,unit,category) VALUES (?,100,'台','現在の分類') RETURNING id", PRODUCT);
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, "kg", "10", "1000");
        item(slip, PRODUCT, CATEGORY, " kg ", "-2", "-100");
        item(slip, PRODUCT, CATEGORY, "本", "3", "1000");
        item(slip, PRODUCT, CATEGORY, "kg", "0", "500");
        item(slip, PRODUCT, CATEGORY, null, "5", "200");
        item(slip, PRODUCT, CATEGORY, "　", "0", "70");
        item(slip, PRODUCT, CATEGORY, "kg", null, "30");
        execute("UPDATE slip_items SET product_id=? WHERE slip_id=?", master, slip);

        JsonNode matrix = matrix(DAY, DAY, "day");
        List<JsonNode> all = new ArrayList<>(fiveLevels(matrix, PRODUCT, CATEGORY));
        JsonNode categoryCell = matrix.path("rows").get(0).path("categoryCells").path(CATEGORY);
        all.add(categoryCell);
        JsonNode supplier = read("/suppliers", DAY, DAY).get(0);
        all.add(supplier);
        all.add(read("/breakdown", DAY, DAY).get(0));
        for (JsonNode aggregate : all) {
            quantities(aggregate, 0, "kg", "13", "本", "3");
            assertThat(aggregate.path("unitAverages").size()).isEqualTo(2);
            average(aggregate, "kg", "13", "1100", "84.62");
            average(aggregate, "本", "3", "1000", "333.33");
            excluded(aggregate, "600", "0");
        }
        for (JsonNode aggregate : fiveLevels(matrix, PRODUCT, CATEGORY)) missing(aggregate, "avgUnitPrice");
        assertThat(product(matrix, PRODUCT).path("unitPriceEligible").asBoolean()).isFalse();
        number(matrix.path("grand"), "totalWeight", "16");
        number(matrix.path("grand"), "totalAmount", "2700");
        number(matrix.path("grand"), "totalCount", "7");
        number(categoryCell, "weight", "16");
        number(categoryCell, "amount", "2700");
        number(categoryCell, "count", "7");
        // Existing supplier averages deliberately retain COALESCE(NULL,'kg') and zero-quantity fees.
        number(supplier, "avgUnitPrice", "130.77"); // kg 明細（NULL・空白も kg）の金額 ÷ 重量 = 1700 ÷ 13
        number(supplier, "totalAmount", "2700");
        number(supplier, "slipCount", "1");
        number(supplier, "lineCount", "7");
        assertThat(supplier.path("unitPricePartial").asBoolean()).isTrue();
        assertThat(product(matrix, PRODUCT).path("category").asText()).isEqualTo(CATEGORY);
    }

    @Test
    void tireWithNullUnitIsHonEverywhereAndNeverCountedAsKilograms() throws Exception {
        // 同じ行が「単価統計では本・kg 重量合計では kg」にならない（A 指摘 2026-10-09: 旧 COALESCE との二重実装の解消）
        long slip = purchase(DAY, "CASH");
        item(slip, "廃タイヤ", CATEGORY, null, "4", "400");
        item(slip, PRODUCT, CATEGORY, "", "3", "30");
        item(slip, PRODUCT, CATEGORY, "kg", "2", "20");
        JsonNode supplier = read("/suppliers", DAY, DAY).get(0);
        number(supplier, "avgUnitPrice", "10"); // kg 側 = (30 + 20) ÷ (3 + 2)。タイヤの 400 ÷ 4 を混ぜない
        JsonNode matrix = matrix(DAY, DAY, "day");
        quantities(matrix.path("grand"), 0, "kg", "5", "本", "4");
    }

    @Test
    void allSupportedWhitespaceNormalizesOnlyInsideTheNewQuantityContract() throws Exception {
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, null, "1", "10");
        item(slip, PRODUCT, CATEGORY, "", "1", "20");
        item(slip, PRODUCT, CATEGORY, " \t\n\r\f\u000b　", "1", "30");
        item(slip, PRODUCT, CATEGORY, "\tkg\n", "1", "40");
        item(slip, PRODUCT, CATEGORY, "　kg　", "1", "50");
        item(slip, PRODUCT, CATEGORY, null, "0", "60");
        item(slip, PRODUCT, CATEGORY, "　", null, "70");
        JsonNode matrix = matrix(DAY, DAY, "day");
        for (JsonNode aggregate : fiveLevels(matrix, PRODUCT, CATEGORY)) {
            quantities(aggregate, 0, "kg", "5");
            average(aggregate, "kg", "5", "150", "30");
            excluded(aggregate, "130", "0");
        }
        number(matrix.path("grand"), "totalAmount", "280");
        number(matrix.path("grand"), "totalWeight", "5");
        number(matrix.path("grand"), "totalCount", "7");
    }

    @Test
    void nonpositiveUnitNetTotalsHaveNullAveragesAndPositiveAveragesRoundHalfUp() throws Exception {
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, "kg", "2", "100");
        item(slip, PRODUCT, CATEGORY, "kg", "-2", "50");
        item(slip, PRODUCT, CATEGORY, "本", "-3", "-300");
        item(slip, PRODUCT, CATEGORY, "台", "0", "20");
        item(slip, PRODUCT, CATEGORY, "枚", "8", "1");
        execute("UPDATE slip_items SET gross_weight=90 WHERE slip_id=? AND unit='台'", slip);
        JsonNode matrix = matrix(DAY, DAY, "day");
        List<JsonNode> all = new ArrayList<>(fiveLevels(matrix, PRODUCT, CATEGORY));
        all.add(read("/suppliers", DAY, DAY).get(0));
        all.add(read("/breakdown", DAY, DAY).get(0));
        for (JsonNode aggregate : all) {
            quantities(aggregate, 0, "kg", "0", "本", "-3", "台", "0", "枚", "8");
            average(aggregate, "kg", "0", "150", null);
            average(aggregate, "本", "-3", "-300", null);
            average(aggregate, "台", "0", "0", null);
            average(aggregate, "枚", "8", "1", "0.13");
            excluded(aggregate, "20", "0");
        }
        number(matrix.path("grand"), "totalWeight", "5");
        number(matrix.path("grand"), "totalAmount", "-129");
    }

    @Test
    void categoryQuantitiesFollowOneResolvedCategoryIncludingPriorSnapshotsAndConflicts() throws Exception {
        long current = purchase(DAY, "CASH");
        item(current, PRODUCT, "Ｚ類", "kg", "2", "100");
        item(current, PRODUCT, null, "本", "1", "900");
        item(current, OTHER, "Ａ類", "kg", "4", "400");
        item(current, "未分類のみ", null, "kg", "5", "50");
        item(current, "同額の品目", "Ｂ類", "kg", "1", "60");
        item(current, "同額の品目", "Ａ類", "kg", "1", "60");
        long previous = purchase(DAY.minusDays(1), "CASH");
        item(previous, PRODUCT, "Ａ類", "台", "3", "200");

        JsonNode matrix = matrix(DAY, DAY, "day");
        JsonNode product = product(matrix, PRODUCT);
        assertThat(product.path("category").asText()).isEqualTo("Ａ類");
        assertThat(product.path("categoryConflict").asBoolean()).isTrue();
        assertThat(product(matrix, "同額の品目").path("category").asText()).isEqualTo("Ａ類");
        assertThat(product(matrix, "同額の品目").path("categoryConflict").asBoolean()).isTrue();
        JsonNode resolved = category(matrix, "Ａ類");
        assertThat(strings(resolved.path("products"))).containsExactly(PRODUCT, OTHER, "同額の品目");
        assertThat(resolved.path("hasCategoryConflict").asBoolean()).isTrue();
        quantities(resolved, 0, "kg", "8", "本", "1");
        average(resolved, "kg", "8", "620", "77.50");
        average(resolved, "本", "1", "900", "900");
        number(resolved, "totalAmount", "1520");
        number(resolved, "totalCount", "5");
        JsonNode rowCategories = matrix.path("rows").get(0).path("categoryCells");
        assertThat(rowCategories.isObject()).isTrue();
        assertThat(rowCategories.size()).isEqualTo(2);
        JsonNode resolvedCell = rowCategories.path("Ａ類");
        quantities(resolvedCell, 0, "kg", "8", "本", "1");
        average(resolvedCell, "kg", "8", "620", "77.50");
        number(resolvedCell, "amount", "1520");
        number(resolvedCell, "count", "5");
        quantities(rowCategories.path("未分類"), 0, "kg", "5");
        assertThat(rowCategories.path("Ｚ類").isMissingNode()).isTrue();
        assertThat(rowCategories.path("Ｂ類").isMissingNode()).isTrue();
        JsonNode unknown = category(matrix, "未分類");
        quantities(unknown, 0, "kg", "5");
        assertThat(unknown.path("hasCategoryConflict").asBoolean()).isFalse();
        number(unknown, "totalAmount", "50");
        assertThat(matrix.path("categoryTotals").size()).isEqualTo(2);
        assertThat(matrix.path("categoryTotals").get(0).path("category").asText()).isEqualTo("Ａ類");
        quantities(matrix.path("grand"), 0, "kg", "13", "本", "1");
        number(matrix.path("grand"), "totalAmount", "1570");
        breakdown(product.path("previousQuantityBreakdown"), 0, 0, "台", "3");
    }

    @Test
    void aSingleRealCategoryWinsOverLargerUnclassifiedAmountsWithoutConflict() throws Exception {
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, "kg", "1", "100");
        item(slip, PRODUCT, null, "本", "9", "900");
        JsonNode matrix = matrix(DAY, DAY, "day");
        assertThat(product(matrix, PRODUCT).path("category").asText()).isEqualTo(CATEGORY);
        assertThat(product(matrix, PRODUCT).path("categoryConflict").asBoolean()).isFalse();
        assertThat(matrix.path("categoryTotals").size()).isEqualTo(1);
        JsonNode category = category(matrix, CATEGORY);
        quantities(category, 0, "kg", "1", "本", "9");
        number(category, "totalAmount", "1000");
        assertThat(category.path("hasCategoryConflict").asBoolean()).isFalse();
    }

    @Test
    void previousPeriodHasEqualInclusiveDaysAndKeepsUnitsAndProductsAbsentFromCurrentPeriod() throws Exception {
        long current = purchase(DAY, "CASH");
        item(current, PRODUCT, CATEGORY, "kg", "6", "600");
        long currentEnd = purchase(DAY.plusDays(2), "TRANSFER");
        item(currentEnd, OTHER, CATEGORY, "本", "2", "80");
        long previousStart = purchase(DAY.minusDays(3), "CASH");
        item(previousStart, PRODUCT, CATEGORY, "本", "3", "90");
        long previousMiddle = purchase(DAY.minusDays(2), "CASH");
        item(previousMiddle, "前期のみの品目", CATEGORY, "台", "4", "400");
        long previousEnd = purchase(DAY.minusDays(1), "CASH");
        item(previousEnd, PRODUCT, CATEGORY, "kg", "2", "100");
        item(previousEnd, PRODUCT, CATEGORY, null, "1", "50");
        item(previousEnd, PRODUCT, CATEGORY, "kg", "0", "30");
        for (LocalDate outside : List.of(DAY.minusDays(4), DAY.plusDays(3))) {
            long slip = purchase(outside, "CASH");
            item(slip, PRODUCT, CATEGORY, "kg", "9999", "999900");
        }

        JsonNode matrix = matrix(DAY, DAY.plusDays(2), "day");
        assertThat(strings(matrix.path("products"))).containsExactly(PRODUCT, OTHER);
        JsonNode product = product(matrix, PRODUCT);
        quantities(product, 0, "kg", "6");
        breakdown(product.path("previousQuantityBreakdown"), 0, 0, "kg", "3", "本", "3");
        unitAverage(product.path("previousUnitAverages"), "kg", "3", "150", "50");
        unitAverage(product.path("previousUnitAverages"), "本", "3", "90", "30");
        excludedValues(product.path("previousExcludedAmounts"), "30", "0");
        number(product, "prevPeriodDeltaPct", "122.22");
        number(product, "avgUnitPrice", "100");
        number(product, "prevPeriodUnitPriceDeltaPct", "66.67");
        JsonNode grand = matrix.path("grand");
        quantities(grand, 0, "kg", "6", "本", "2");
        breakdown(grand.path("previousQuantityBreakdown"), 0, 0, "kg", "3", "本", "3", "台", "4");
        unitAverage(grand.path("previousUnitAverages"), "台", "4", "400", "100");
        excludedValues(grand.path("previousExcludedAmounts"), "30", "0");
        number(grand, "totalAmount", "680");
        number(grand, "totalCount", "2");
        number(grand, "prevPeriodDeltaPct", "1.49");
        number(grand, "prevPeriodUnitPriceDeltaPct", "66.67");
        JsonNode newProduct = product(matrix, OTHER);
        breakdown(newProduct.path("previousQuantityBreakdown"), 0, 0);
        assertThat(newProduct.path("previousUnitAverages").isArray()).isTrue();
        assertThat(newProduct.path("previousUnitAverages").isEmpty()).isTrue();
        excludedValues(newProduct.path("previousExcludedAmounts"), "0", "0");
        missing(newProduct, "prevPeriodDeltaPct");
    }

    @Test
    void emptyCurrentMatrixStillReturnsAnHonestPreviousGrandWithoutCreatingCurrentColumns() throws Exception {
        long previous = purchase(DAY.minusDays(1), "CASH");
        item(previous, PRODUCT, CATEGORY, "本", "2", "200");
        JsonNode matrix = matrix(DAY, DAY, "day");
        for (String field : List.of("products", "rows", "productTotals", "categoryTotals")) {
            assertThat(matrix.path(field).isArray()).isTrue();
            assertThat(matrix.path(field).isEmpty()).isTrue();
        }
        JsonNode grand = matrix.path("grand");
        quantities(grand, 0);
        assertThat(grand.path("unitAverages").isArray()).isTrue();
        assertThat(grand.path("unitAverages").isEmpty()).isTrue();
        excluded(grand, "0", "0");
        breakdown(grand.path("previousQuantityBreakdown"), 0, 0, "本", "2");
        unitAverage(grand.path("previousUnitAverages"), "本", "2", "200", "100");
        number(grand, "totalAmount", "0");
        number(grand, "totalCount", "0");
        number(grand, "prevPeriodDeltaPct", "-100");
        missing(grand, "avgUnitPrice");
        missing(grand, "prevPeriodUnitPriceDeltaPct");
    }

    @Test
    void emptyPeriodsExposeEmptyListsAndZeroCountersWithoutFabricatedAverages() throws Exception {
        JsonNode matrix = matrix(DAY, DAY, "day");
        JsonNode grand = matrix.path("grand");
        quantities(grand, 0);
        breakdown(grand.path("previousQuantityBreakdown"), 0, 0);
        for (String field : List.of("unitAverages", "previousUnitAverages")) {
            assertThat(grand.path(field).isArray()).isTrue();
            assertThat(grand.path(field).isEmpty()).isTrue();
        }
        excluded(grand, "0", "0");
        excludedValues(grand.path("previousExcludedAmounts"), "0", "0");
        missing(grand, "avgUnitPrice");
        missing(grand, "prevPeriodDeltaPct");
        for (String suffix : List.of("/suppliers", "/breakdown")) {
            JsonNode rows = read(suffix, DAY, DAY);
            assertThat(rows.isArray()).isTrue();
            assertThat(rows.isEmpty()).isTrue();
        }
        assertThat(cell(DAY, DAY, PRODUCT).isEmpty()).isTrue();
    }

    static Stream<Arguments> recordedPurchaseStates() {
        return Stream.of(Arguments.of("PURCHASE", "PRINTED"), Arguments.of("PURCHASE", "LEDGER_CONFIRMED"),
                Arguments.of("PURCHASE", "SAVED"), Arguments.of("PURCHASE", "VOID"), Arguments.of("PURCHASE", null),
                Arguments.of(null, "SAVED"), Arguments.of(null, "VOID"));
    }

    @ParameterizedTest(name = "recorded {0}/{1} is not filtered by slip status")
    @MethodSource("recordedPurchaseStates")
    void recordedPurchasesUseEntryDateAndKeepAllExistingStatuses(String type, String state) throws Exception {
        long slip = recorded(DAY, DAY.minusYears(1).atStartOfDay(), type, state, "999", "9999", "TRANSFER", null, "記帳の顧客");
        item(slip, PRODUCT, CATEGORY, "kg", "2", "200");
        JsonNode matrix = matrix(DAY, DAY, "day");
        for (JsonNode aggregate : fiveLevels(matrix, PRODUCT, CATEGORY)) quantities(aggregate, 0, "kg", "2");
        number(matrix.path("grand"), "totalAmount", "200");
        number(matrix.path("grand"), "totalCount", "1");
        JsonNode supplier = read("/suppliers", DAY, DAY).get(0);
        quantities(supplier, 0, "kg", "2");
        assertThat(supplier.path("lastEntryDate").asText()).isEqualTo(DAY.toString());
        quantities(read("/breakdown", DAY, DAY).get(0), 0, "kg", "2");
        JsonNode detail = cell(DAY, DAY, PRODUCT).get(0);
        assertThat(detail.path("slipId").asLong()).isEqualTo(slip);
        assertThat(detail.path("entryDate").asText()).isEqualTo(DAY.toString());
        assertThat(detail.path("recordedUnit").asText()).isEqualTo("kg");
    }

    @Test
    void residualSalesUnrecordedPurchasesAndOutOfRangeEntriesStayOutsideEveryCurrentView() throws Exception {
        long sale = recorded(DAY, DAY.atStartOfDay(), "SALE", "LEDGER_CONFIRMED", "99", "9900", "CASH", null, "売り先");
        item(sale, PRODUCT, CATEGORY, "kg", "99", "9900");
        long unrecorded = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "88", "8800", null, "未記入");
        item(unrecorded, PRODUCT, CATEGORY, "本", "88", "8800");
        for (LocalDate outside : List.of(DAY.minusDays(2), DAY.plusDays(1))) {
            long id = recorded(outside, DAY.atStartOfDay(), "PURCHASE", "SAVED", "77", "7700", "CASH", null, "範囲外");
            item(id, PRODUCT, CATEGORY, "台", "77", "7700");
        }
        JsonNode matrix = matrix(DAY, DAY, "day");
        quantities(matrix.path("grand"), 0);
        breakdown(matrix.path("grand").path("previousQuantityBreakdown"), 0, 0);
        number(matrix.path("grand"), "totalAmount", "0");
        assertThat(matrix.path("rows").isEmpty()).isTrue();
        assertThat(read("/suppliers", DAY, DAY).isEmpty()).isTrue();
        assertThat(read("/breakdown", DAY, DAY).isEmpty()).isTrue();
        assertThat(cell(DAY, DAY, PRODUCT).isEmpty()).isTrue();
    }

    @ParameterizedTest(name = "{0} buckets preserve the selected inclusive window")
    @ValueSource(strings = {"day", "week", "month", "year"})
    void allFourGranularitiesUseCorrectCalendarBoundariesAndMatchingQuantityBuckets(String granularity) throws Exception {
        LocalDate from = LocalDate.of(2026, 12, 27);
        LocalDate to = LocalDate.of(2027, 1, 4);
        String[][] fixtures = {{"2026-12-27", "kg", "1"}, {"2026-12-28", "本", "2"},
                {"2026-12-31", "kg", "3"}, {"2027-01-01", "本", "4"}, {"2027-01-04", "kg", "5"}};
        for (String[] row : fixtures) {
            long slip = purchase(LocalDate.parse(row[0]), "CASH");
            item(slip, PRODUCT, CATEGORY, row[1], row[2], decimal(row[2]).multiply(new BigDecimal("100")).toPlainString());
        }
        for (LocalDate outside : List.of(from.minusDays(1), to.plusDays(1))) {
            long slip = purchase(outside, "CASH");
            item(slip, PRODUCT, CATEGORY, "台", "99", "9900");
        }
        String[] expected = switch (granularity) {
            case "day" -> new String[]{"2026-12-27,2026-12-27,2026-12-27,1,0,100,1",
                    "2026-12-28,2026-12-28,2026-12-28,0,2,200,1", "2026-12-31,2026-12-31,2026-12-31,3,0,300,1",
                    "2027-01-01,2027-01-01,2027-01-01,0,4,400,1", "2027-01-04,2027-01-04,2027-01-04,5,0,500,1"};
            case "week" -> new String[]{"2026-12-21,2026-12-21,2026-12-27,1,0,100,1",
                    "2026-12-28,2026-12-28,2027-01-03,3,6,900,3", "2027-01-04,2027-01-04,2027-01-10,5,0,500,1"};
            case "month" -> new String[]{"2026-12,2026-12-01,2026-12-31,4,2,600,3", "2027-01,2027-01-01,2027-01-31,5,4,900,2"};
            default -> new String[]{"2026,2026-01-01,2026-12-31,4,2,600,3", "2027,2027-01-01,2027-12-31,5,4,900,2"};
        };
        JsonNode matrix = matrix(from, to, granularity);
        assertThat(matrix.path("rows").size()).isEqualTo(expected.length);
        for (int i = 0; i < expected.length; i++) {
            String[] values = expected[i].split(",");
            JsonNode row = matrix.path("rows").get(i);
            assertThat(row.path("bucketLabel").asText()).isEqualTo(values[0]);
            assertThat(row.path("bucketStart").asText()).isEqualTo(values[1]);
            assertThat(row.path("bucketEnd").asText()).isEqualTo(values[2]);
            List<String> units = new ArrayList<>();
            if (!"0".equals(values[3])) units.addAll(List.of("kg", values[3]));
            if (!"0".equals(values[4])) units.addAll(List.of("本", values[4]));
            quantities(row, 0, units.toArray(String[]::new));
            quantities(row.path("cells").path(PRODUCT), 0, units.toArray(String[]::new));
            quantities(row.path("categoryCells").path(CATEGORY), 0, units.toArray(String[]::new));
            number(row, "totalAmount", values[5]);
            number(row, "totalCount", values[6]);
        }
        quantities(matrix.path("grand"), 0, "kg", "9", "本", "6");
        quantities(product(matrix, PRODUCT), 0, "kg", "9", "本", "6");
        number(matrix.path("grand"), "totalAmount", "1500");
        number(matrix.path("grand"), "totalCount", "5");
    }

    @Test
    void supplierIdentityKeepsSameNamedIdsRenamedCustomersAndAnonymousFallbacksSeparate() throws Exception {
        long firstCustomer = insertId("INSERT INTO customers(name,is_sales_partner) VALUES ('改名前',TRUE) RETURNING id");
        long secondCustomer = insertId("INSERT INTO customers(name,is_sales_partner) VALUES ('同じ名前',FALSE) RETURNING id");
        long first = purchase(DAY, "CASH", firstCustomer, "昔の控え名");
        item(first, PRODUCT, CATEGORY, "kg", "2", "200");
        long renamed = purchase(DAY.plusDays(1), "CASH", firstCustomer, "別の控え名");
        item(renamed, PRODUCT, CATEGORY, "kg", "8", "1600");
        long second = purchase(DAY, "CASH", secondCustomer, "同じ名前");
        item(second, PRODUCT, CATEGORY, "本", "3", "900");
        long noIdSameName = purchase(DAY, "CASH", null, "同じ名前");
        item(noIdSameName, PRODUCT, CATEGORY, "kg", "1", "50");
        long anonymous = purchase(DAY, "CASH", null, "匿名甲");
        item(anonymous, PRODUCT, CATEGORY, "本", "2", "100");
        long missingName1 = purchase(DAY, "CASH", null, null);
        item(missingName1, PRODUCT, CATEGORY, "台", "1", "70");
        long missingName2 = purchase(DAY, "CASH", null, null);
        item(missingName2, PRODUCT, CATEGORY, "台", "2", "140");
        long literalNull = purchase(DAY, "CASH", null, "null");
        item(literalNull, PRODUCT, CATEGORY, "kg", "1", "15");
        execute("UPDATE customers SET name='同じ名前' WHERE id=?", firstCustomer);

        JsonNode rows = read("/suppliers", DAY, DAY.plusDays(1));
        assertThat(rows.size()).isEqualTo(6);
        assertThat(rows.get(0).path("customerId").asLong()).isEqualTo(firstCustomer);
        assertThat(rows.get(1).path("customerId").asLong()).isEqualTo(secondCustomer);
        JsonNode firstRow = supplier(rows, firstCustomer, "同じ名前");
        quantities(firstRow, 0, "kg", "10");
        average(firstRow, "kg", "10", "1800", "180");
        number(firstRow, "avgUnitPrice", "180");
        number(firstRow, "totalAmount", "1800");
        number(firstRow, "slipCount", "2");
        number(firstRow, "lineCount", "2");
        assertThat(firstRow.path("salesPartner").asBoolean()).isTrue();
        assertThat(firstRow.path("lastEntryDate").asText()).isEqualTo(DAY.plusDays(1).toString());
        JsonNode secondRow = supplier(rows, secondCustomer, "同じ名前");
        quantities(secondRow, 0, "本", "3");
        average(secondRow, "本", "3", "900", "300");
        missing(secondRow, "avgUnitPrice");
        assertThat(secondRow.path("salesPartner").asBoolean()).isFalse();
        quantities(supplier(rows, null, "同じ名前"), 0, "kg", "1");
        average(supplier(rows, null, "同じ名前"), "kg", "1", "50", "50");
        quantities(supplier(rows, null, "匿名甲"), 0, "本", "2");
        JsonNode missingName = supplier(rows, null, null);
        quantities(missingName, 0, "台", "3");
        average(missingName, "台", "3", "210", "70");
        number(missingName, "slipCount", "2");
        number(missingName, "lineCount", "2");
        quantities(supplier(rows, null, "null"), 0, "kg", "1");
        average(supplier(rows, null, "null"), "kg", "1", "15", "15");
        JsonNode grand = matrix(DAY, DAY.plusDays(1), "day").path("grand");
        quantities(grand, 0, "kg", "12", "本", "5", "台", "3");
        number(grand, "totalAmount", "3075");
    }

    @Test
    void unnamedDetailsBelongOnlyToPaymentBreakdownAndMissingDetailsDoNotInventLocalQuantities() throws Exception {
        long mixed = purchase(DAY, "CASH", null, "有名品目あり");
        item(mixed, PRODUCT, CATEGORY, "kg", "2", "200");
        item(mixed, null, CATEGORY, "本", "3", "300");
        long unnamedOnly = purchase(DAY, "TRANSFER", null, "無名品目のみ");
        item(unnamedOnly, null, CATEGORY, "台", "4", "400");
        recorded(DAY, DAY.atStartOfDay(), "PURCHASE", "VOID", "88", "8800", "MONTHLY", null, "明細なし");

        JsonNode matrix = matrix(DAY, DAY, "day");
        assertThat(strings(matrix.path("products"))).containsExactly(PRODUCT);
        for (JsonNode aggregate : fiveLevels(matrix, PRODUCT, CATEGORY)) quantities(aggregate, 0, "kg", "2");
        number(matrix.path("grand"), "totalAmount", "200");
        number(matrix.path("grand"), "totalCount", "1");
        JsonNode suppliers = read("/suppliers", DAY, DAY);
        assertThat(suppliers.size()).isEqualTo(1);
        quantities(suppliers.get(0), 0, "kg", "2");
        number(suppliers.get(0), "slipCount", "1");
        number(suppliers.get(0), "lineCount", "1");
        JsonNode payment = read("/breakdown", DAY, DAY);
        assertThat(payment.size()).isEqualTo(2);
        JsonNode cash = keyed(payment, "paymentMethod", "CASH");
        quantities(cash, 0, "kg", "2", "本", "3");
        number(cash, "totalAmount", "500");
        JsonNode transfer = keyed(payment, "paymentMethod", "TRANSFER");
        quantities(transfer, 0, "台", "4");
        number(transfer, "totalAmount", "400");
        excluded(transfer, "0", "0");
    }

    @Test
    void paymentRowsGroupMatchingMethodsWithoutMixingSeparateMethodsOrExcludedAmounts() throws Exception {
        long firstCash = purchase(DAY, "CASH");
        item(firstCash, PRODUCT, CATEGORY, "kg", "2", "200");
        item(firstCash, PRODUCT, CATEGORY, "kg", "0", "50");
        long cash = purchase(DAY, "CASH");
        item(cash, PRODUCT, CATEGORY, null, "3", "300");
        long transfer = purchase(DAY, "TRANSFER");
        item(transfer, PRODUCT, CATEGORY, "本", "2", "120");
        item(transfer, PRODUCT, CATEGORY, "本", "-1", "-10");
        long monthly = purchase(DAY, "MONTHLY");
        item(monthly, PRODUCT, CATEGORY, "kg", null, "70");
        long blank = purchase(DAY, "");
        item(blank, PRODUCT, CATEGORY, "枚", "1", "80");

        JsonNode rows = read("/breakdown", DAY, DAY);
        assertThat(rows.size()).isEqualTo(4);
        JsonNode cashRow = keyed(rows, "paymentMethod", "CASH");
        quantities(cashRow, 0, "kg", "5");
        average(cashRow, "kg", "5", "500", "100");
        excluded(cashRow, "50", "0");
        number(cashRow, "totalWeight", "5");
        number(cashRow, "totalAmount", "550");
        JsonNode transferRow = keyed(rows, "paymentMethod", "TRANSFER");
        quantities(transferRow, 0, "本", "1");
        average(transferRow, "本", "1", "110", "110");
        number(transferRow, "totalAmount", "110");
        JsonNode monthlyRow = keyed(rows, "paymentMethod", "MONTHLY");
        quantities(monthlyRow, 0, "kg", "0");
        average(monthlyRow, "kg", "0", "0", null);
        excluded(monthlyRow, "70", "0");
        number(monthlyRow, "totalAmount", "70");
        quantities(keyed(rows, "paymentMethod", ""), 0, "枚", "1");
        number(keyed(rows, "paymentMethod", ""), "totalAmount", "80");
    }

    @Test
    void cellExposesTheRecordedRawUnitWhilePreservingLegacyFallbackFieldsAndOrdering() throws Exception {
        long first = recorded(DAY, DAY.minusMonths(1).atStartOfDay(), "PURCHASE", "VOID", "999", "9999", "CASH", null, "最初の控え名");
        item(first, PRODUCT, CATEGORY, null, "2", "100");
        item(first, PRODUCT, CATEGORY, " kg ", "3", "300");
        long second = recorded(DAY.plusDays(1), DAY.minusMonths(2).atStartOfDay(), "PURCHASE", "SAVED", "999", "9999", "TRANSFER", null, "次の控え名");
        item(second, PRODUCT, CATEGORY, "本", "1", "200");
        long sale = recorded(DAY, DAY.atStartOfDay(), "SALE", "PRINTED", "9", "900", "CASH", null, "除外される売り");
        item(sale, PRODUCT, CATEGORY, "台", "9", "900");
        item(second, OTHER, CATEGORY, "kg", "8", "800");
        execute("UPDATE cash_ledger_entries SET confirmed_at=? WHERE slip_id=?", DAY.atTime(8, 0), first);
        execute("UPDATE cash_ledger_entries SET confirmed_at=? WHERE slip_id=?", DAY.atTime(9, 0), second);

        JsonNode rows = cell(DAY, DAY.plusDays(1), PRODUCT);
        assertThat(rows.size()).isEqualTo(3);
        assertThat(rows.get(0).path("slipId").asLong()).isEqualTo(first);
        assertThat(rows.get(1).path("slipId").asLong()).isEqualTo(first);
        assertThat(rows.get(2).path("slipId").asLong()).isEqualTo(second);
        JsonNode unknown = amountRow(rows, "100");
        assertThat(unknown.path("unit").asText()).isEqualTo("kg");
        // 単位が空でも「不明」にせず kg として出す（大王 2026-10-09: 単位は kg か 本 のみ）
        assertThat(unknown.path("recordedUnit").asText()).isEqualTo("kg");
        assertThat(unknown.path("customerName").asText()).isEqualTo("最初の控え名");
        assertThat(unknown.path("entryDate").asText()).isEqualTo(DAY.toString());
        assertThat(unknown.path("paymentMethod").asText()).isEqualTo("CASH");
        number(unknown, "netWeight", "2");
        assertThat(unknown.path("entryId").isIntegralNumber()).isTrue();
        assertThat(unknown.path("slipNo").isIntegralNumber()).isTrue();
        JsonNode spaced = amountRow(rows, "300");
        assertThat(spaced.path("unit").asText()).isEqualTo("kg");
        assertThat(spaced.path("recordedUnit").asText()).isEqualTo("kg");
        JsonNode counted = amountRow(rows, "200");
        assertThat(counted.path("unit").asText()).isEqualTo("本");
        assertThat(counted.path("recordedUnit").asText()).isEqualTo("本");
    }

    @ParameterizedTest(name = "ADMIN/OPERATOR/anonymous authorization for {0}")
    @ValueSource(strings = {"", "/suppliers", "/breakdown", "/cell"})
    void modifiedEndpointsAllowBothBusinessRolesWithRealSignedJwt(String suffix) throws Exception {
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, "kg", "2", "200");
        mvc.perform(request(suffix, DAY, DAY, "ADMIN").param("productName", PRODUCT)).andExpect(status().isOk());
        mvc.perform(request(suffix, DAY, DAY, "OPERATOR").param("productName", PRODUCT)).andExpect(status().isOk());
        mvc.perform(request(suffix, DAY, DAY, null).param("productName", PRODUCT)).andExpect(status().isUnauthorized());
        mvc.perform(request(suffix, DAY, DAY, null).param("productName", PRODUCT)
                .header("Authorization", "Bearer forged")).andExpect(status().isUnauthorized());
    }

    @Test
    void unsupportedGranularityIsBadRequestAndDoesNotChangeStoredData() throws Exception {
        long slip = purchase(DAY, "CASH");
        item(slip, PRODUCT, CATEGORY, "kg", "2", "200");
        String before = databaseState();
        for (String invalid : List.of("quarter", "DAY", "day'); DROP TABLE slips; --")) {
            mvc.perform(request("", DAY, DAY, "ADMIN").param("granularity", invalid)).andExpect(status().isBadRequest());
        }
        quantities(matrix(DAY, DAY, "day").path("grand"), 0, "kg", "2");
        assertThat(databaseState()).isEqualTo(before);
    }

    private JsonNode matrix(LocalDate from, LocalDate to, String granularity) throws Exception {
        return response(request("", from, to, "ADMIN").param("granularity", granularity));
    }

    private JsonNode read(String suffix, LocalDate from, LocalDate to) throws Exception {
        return response(request(suffix, from, to, "ADMIN"));
    }

    private JsonNode cell(LocalDate from, LocalDate to, String product) throws Exception {
        return response(request("/cell", from, to, "ADMIN").param("productName", product));
    }

    private JsonNode response(MockHttpServletRequestBuilder request) throws Exception {
        return JSON.readTree(mvc.perform(request).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray());
    }

    private MockHttpServletRequestBuilder request(String suffix, LocalDate from, LocalDate to, String role) {
        MockHttpServletRequestBuilder request = get(PATH + suffix).contextPath("/api")
                .param("dateFrom", from.toString()).param("dateTo", to.toString());
        if (role != null) request.header("Authorization", "Bearer " + JWT.generateToken(7L, "数量検証", role, 1L));
        return request;
    }

    private JsonNode product(JsonNode matrix, String name) {
        return keyed(matrix.path("productTotals"), "productName", name);
    }

    private JsonNode category(JsonNode matrix, String name) {
        return keyed(matrix.path("categoryTotals"), "category", name);
    }

    private JsonNode bucket(JsonNode matrix, String label) {
        return keyed(matrix.path("rows"), "bucketLabel", label);
    }

    private JsonNode keyed(JsonNode rows, String field, String value) {
        assertThat(rows.isArray()).isTrue();
        for (JsonNode row : rows) if (value.equals(row.path(field).asText())) return row;
        throw new AssertionError("Missing " + field + "=" + value + " in " + rows);
    }

    private JsonNode supplier(JsonNode rows, Long id, String name) {
        for (JsonNode row : rows) {
            Long actualId = row.path("customerId").isNumber() ? row.path("customerId").asLong() : null;
            String actualName = row.path("customerName").isTextual() ? row.path("customerName").asText() : null;
            if (Objects.equals(id, actualId) && Objects.equals(name, actualName)) return row;
        }
        throw new AssertionError("Missing customer (" + id + "," + name + ") in " + rows);
    }

    private JsonNode amountRow(JsonNode rows, String amount) {
        for (JsonNode row : rows) if (row.path("amount").decimalValue().compareTo(decimal(amount)) == 0) return row;
        throw new AssertionError("Missing amount " + amount);
    }

    private List<JsonNode> fiveLevels(JsonNode matrix, String product, String category) {
        JsonNode row = matrix.path("rows").get(0);
        return List.of(row.path("cells").path(product), row, product(matrix, product), category(matrix, category), matrix.path("grand"));
    }

    private List<String> strings(JsonNode values) {
        List<String> out = new ArrayList<>();
        values.forEach(value -> out.add(value.asText()));
        return out;
    }

    private void quantities(JsonNode owner, long unknown, String... units) {
        breakdown(owner.path("quantityBreakdown"), unknown, 0, units);
    }

    private void breakdown(JsonNode actual, long unknown, long missing, String... units) {
        assertThat(actual.isObject()).isTrue();
        assertThat(actual.path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(actual.path("unknownUnitRows").asLong()).isEqualTo(unknown);
        assertThat(actual.path("missingDetailSlips").isIntegralNumber()).isTrue();
        assertThat(actual.path("missingDetailSlips").asLong()).isEqualTo(missing);
        JsonNode quantities = actual.path("quantities");
        assertThat(quantities.isArray()).isTrue();
        assertThat(quantities.size()).isEqualTo(units.length / 2);
        for (int i = 0; i < units.length; i += 2) number(keyed(quantities, "unit", units[i]), "quantity", units[i + 1]);
    }

    private void average(JsonNode owner, String unit, String quantity, String amount, String average) {
        unitAverage(owner.path("unitAverages"), unit, quantity, amount, average);
    }

    private void unitAverage(JsonNode rows, String unit, String quantity, String amount, String average) {
        JsonNode row = keyed(rows, "unit", unit);
        number(row, "quantity", quantity);
        number(row, "amountWithQuantity", amount);
        if (average == null) missing(row, "avgUnitPrice");
        else number(row, "avgUnitPrice", average);
    }

    private void excluded(JsonNode owner, String zero, String unknown) {
        excludedValues(owner.path("excludedAmounts"), zero, unknown);
    }

    private void excludedValues(JsonNode actual, String zero, String unknown) {
        assertThat(actual.isObject()).isTrue();
        number(actual, "zeroQuantityAmount", zero);
        number(actual, "unknownUnitAmount", unknown);
    }

    private void number(JsonNode row, String field, String expected) {
        assertThat(row.path(field).isNumber()).as("%s is a JSON number", field).isTrue();
        assertThat(row.path(field).decimalValue()).as(field).isEqualByComparingTo(expected);
    }

    private void missing(JsonNode row, String field) {
        JsonNode value = row.path(field);
        assertThat(value.isMissingNode() || value.isNull()).as("%s stays null or omitted", field).isTrue();
    }

    private long purchase(LocalDate date, String method) throws Exception {
        return purchase(date, method, null, "数量回帰・顧客");
    }

    private long purchase(LocalDate date, String method, Long customerId, String name) throws Exception {
        return recorded(date, date.atTime(10, 0), "PURCHASE", "LEDGER_CONFIRMED", "999", "9999", method, customerId, name);
    }

    private long recorded(LocalDate date, LocalDateTime transactionDate, String type, String state,
                          String headerWeight, String amount, String method, Long customerId, String name) throws Exception {
        long slip = slip(transactionDate, type, state, headerWeight, amount, customerId, name);
        execute("INSERT INTO cash_ledger_entries(entry_date,slip_id,slip_no,customer_name,amount,payment_method) "
                        + "SELECT ?,s.id,s.slip_no,s.customer_name,?,? FROM slips s WHERE s.id=?", date, decimal(amount), method, slip);
        return slip;
    }

    private long slip(LocalDateTime transactionDate, String type, String state, String headerWeight, String amount,
                      Long customerId, String name) throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,slip_type,status,total_net_weight,total_amount,customer_id,customer_name) "
                        + "VALUES (?,?,?,?,?,?,?,?) RETURNING id", ++slipNumber, transactionDate, type, state,
                decimal(headerWeight), decimal(amount), customerId, name);
    }

    private void item(long slip, String product, String category, String unit, String net, String amount) throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_name,category,unit,gross_weight,net_weight,amount) "
                        + "VALUES (?,?,?,?,?,0,?,?)", slip, lineNumbers.merge(slip, 1, Integer::sum), product, category, unit,
                decimal(net), decimal(amount));
    }

    private BigDecimal decimal(String value) {
        return value == null ? null : new BigDecimal(value);
    }

    private String databaseState() throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "SELECT jsonb_build_object('slips',(SELECT jsonb_agg(to_jsonb(s) ORDER BY id) FROM slips s), "
                        + "'items',(SELECT jsonb_agg(to_jsonb(si) ORDER BY id) FROM slip_items si), "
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
