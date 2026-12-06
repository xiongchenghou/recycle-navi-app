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
import com.scrapmetalrecycling.controller.CashManagementController;
import com.scrapmetalrecycling.mapper.*;
import com.scrapmetalrecycling.service.*;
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
import java.sql.SQLException;
import java.sql.Savepoint;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Read-only ledger quantity contracts through real MyBatis, PostgreSQL 15 and
 * signed-JWT HTTP requests. All SQL fixtures belong to this disposable container
 * and roll back per test; no Spring schedulers or external business DB is used. */
@Testcontainers(disabledWithoutDocker = true)
class LedgerQuantityIntegrationTest {
    private static final LocalDate DAY = LocalDate.of(2026, 9, 16);
    private static final String PRODUCT = "帳簿数量回帰・同一品目";
    private static final String SUMMARY = "/api/cash/ledger/quantity-summary";
    private static final String PRODUCTS = "/api/cash/ledger/product-summary";
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL);
    private static final JwtUtil JWT = new JwtUtil("ledger-quantity-test-secret-0123456789abcdef", 3_600_000L);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("ledger_quantity_test").withUsername("test").withPassword("test");

    private static SqlSessionFactory factory;
    private SqlSession session;
    private CashLedgerEntryMapper ledgerMapper;
    private CashManagementService service;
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
        configuration.setEnvironment(new Environment("ledger-quantity", new JdbcTransactionFactory(), source));
        configuration.addMapper(LedgerAnalyticsMapper.class);
        configuration.addMapper(CashLedgerEntryMapper.class);
        configuration.addMapper(SlipMapper.class);
        configuration.addMapper(SlipItemMapper.class);
        factory = new MybatisSqlSessionFactoryBuilder().build(configuration);
    }

    @BeforeEach
    void prepareRollbackFixture() throws Exception {
        session = factory.openSession(false);
        execute("DELETE FROM slips");
        slipNumber = 910_000;
        lineNumbers = new LinkedHashMap<>();
        ledgerMapper = session.getMapper(CashLedgerEntryMapper.class);
        service = new CashManagementService(mock(CashDepositMapper.class), ledgerMapper,
                mock(CashExpenseMapper.class), mock(ExpenseCategoryMapper.class), mock(DailyCashCountMapper.class),
                session.getMapper(SlipMapper.class), session.getMapper(SlipItemMapper.class),
                mock(InventoryService.class), mock(SlipAuditService.class), mock(PurchasePayableMapper.class),
                mock(PurchasePaymentMapper.class), mock(CustomerMapper.class), mock(CashAuditLogMapper.class),
                mock(ExpenseAccountMapper.class), mock(ExpenseAccountService.class),
                session.getMapper(LedgerAnalyticsMapper.class), mock(CashBusinessLinkProjector.class),
                mock(CashControlService.class), mock(DailyCashOpeningMapper.class),
                mock(com.scrapmetalrecycling.service.CashSpentService.class),
                mock(com.scrapmetalrecycling.mapper.DailyCashStampOutMapper.class),
                mock(com.scrapmetalrecycling.mapper.PaymentAllocationMapper.class));
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        mvc = MockMvcBuilders.standaloneSetup(new CashManagementController(service,
                        mock(ExpenseAccountService.class), mock(CashBusinessTransactionService.class),
                        mock(com.scrapmetalrecycling.service.CurrentActorService.class),
                        mock(com.scrapmetalrecycling.service.CashReplenishService.class),
                        mock(com.scrapmetalrecycling.service.CashSettlementDraftService.class),
                        mock(com.scrapmetalrecycling.service.CashLedgerAmendService.class),
                        mock(com.scrapmetalrecycling.service.CashReconcileService.class),
                        mock(com.scrapmetalrecycling.service.CashSpentService.class),
                        mock(com.scrapmetalrecycling.service.CashChangeTimelineService.class),
                        mock(com.scrapmetalrecycling.service.DailyBusinessReportService.class),
                org.mockito.Mockito.mock(com.scrapmetalrecycling.service.FieldSlipPrintMarker.class)))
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
    void summarySplitsRecordedUnitsAndAmountsWithoutChangingCashOrDailyTotals() throws Exception {
        long master = insertId("INSERT INTO products(name,unit_price,unit,category) VALUES (?,100,'台','現在分類') RETURNING id", PRODUCT);
        long slip = recorded(DAY, DAY.minusMonths(1).atStartOfDay(), "PURCHASE", "LEDGER_CONFIRMED", "999", "7777", "CASH");
        item(slip, master, PRODUCT, " kg ", "0", "10", "1000");
        item(slip, master, PRODUCT, "kg", "0", "-2", "-100");
        item(slip, master, PRODUCT, "本", "0", "3", "1000");
        item(slip, master, PRODUCT, "kg", "0", "0", "500");
        item(slip, master, PRODUCT, null, "0", "5", "200");
        item(slip, master, PRODUCT, "　", "0", "0", "70");
        item(slip, master, PRODUCT, "kg", "0", null, "30");
        String before = databaseState();
        JsonNode dailyBefore = JSON.valueToTree(service.getLedgerDailyTotals(DAY, DAY));

        JsonNode summary = read(SUMMARY, "ADMIN", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0, "kg", "13", "本", "3");
        assertThat(summary.path("unitAverages").size()).isEqualTo(2);
        average(summary.path("unitAverages"), "kg", "13", "1100", "84.62");
        average(summary.path("unitAverages"), "本", "3", "1000", "333.33");
        excluded(summary.path("excludedAmounts"), "600", "0");
        assertThat(ledgerMapper.sumCashByDateRange(DAY, DAY)).isEqualByComparingTo("7777");
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("7777");
        JsonNode dailyAfter = JSON.valueToTree(service.getLedgerDailyTotals(DAY, DAY));
        assertThat(dailyAfter).isEqualTo(dailyBefore);
        assertThat(dailyBefore.size()).isEqualTo(1);
        number(dailyBefore.get(0), "cashOut", "7777");
        number(dailyBefore.get(0), "nonCashOut", "0");
        assertThat(dailyBefore.get(0).path("count").asInt()).isEqualTo(1);
        assertThat(databaseState()).as("all reads preserve slips, details and ledger rows").isEqualTo(before);
    }

    @Test
    void eachOldProductUnitKeyReceivesOnlyItsOwnRawUnitAnalysisAndKeepsRanksCountsAndSlipIds() throws Exception {
        long first = purchase("CASH", "20", "2150");
        item(first, PRODUCT, "kg", "0", "2", "200");
        item(first, PRODUCT, null, "0", "5", "500");
        item(first, PRODUCT, "本", "0", "3", "900");
        item(first, PRODUCT, " kg ", "0", "4", "400");
        item(first, PRODUCT, "", "0", "7", "70");
        item(first, PRODUCT, " ", "0", "8", "80");
        long second = purchase("MONTHLY", "1", "150");
        item(second, PRODUCT, "kg", "0", "1", "150");

        JsonNode rows = read(PRODUCTS, "OPERATOR", DAY, DAY);
        // 品名＋実効単位で束ねる（大王 2026-10-09: 単位は kg か 本 のみ。"kg"・" kg "・NULL・空・空白は全部 kg の 1 行）
        assertThat(rows.size()).isEqualTo(2);
        JsonNode kg = legacyProduct(rows, PRODUCT, "kg");
        number(kg, "totalWeight", "27");
        number(kg, "totalAmount", "1400");
        number(kg, "avgUnitPrice", "51.85");
        assertThat(kg.path("count").asInt()).isEqualTo(6);
        assertThat(ids(kg.path("slipIds"))).containsExactlyInAnyOrder(first, second).doesNotHaveDuplicates();
        breakdown(kg.path("quantityBreakdown"), 0, 0, "kg", "27");
        average(kg.path("unitAverages"), "kg", "27", "1400", "51.85");
        excluded(kg.path("excludedAmounts"), "0", "0");

        JsonNode counted = legacyProduct(rows, PRODUCT, "本");
        breakdown(counted.path("quantityBreakdown"), 0, 0, "本", "3");
        average(counted.path("unitAverages"), "本", "3", "900", "300");
        assertThat(counted.path("unitAverages").size()).isEqualTo(1);
        missing(counted, "avgUnitPrice");
        assertThat(ids(counted.path("slipIds"))).containsExactly(first);
        breakdown(read(SUMMARY, "ADMIN", DAY, DAY).path("quantityBreakdown"), 0, 0, "kg", "27", "本", "3");
        assertThat(ledgerMapper.sumCashByDateRange(DAY, DAY)).isEqualByComparingTo("2150");
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("2300");
    }

    @Test
    void unnamedDetailsBelongToWholeLedgerQuantityWithoutInventingAProductRankingRow() throws Exception {
        long slip = purchase("CASH", "5", "500");
        item(slip, null, "kg", "0", "4", "400");
        item(slip, PRODUCT, "本", "0", "1", "100");
        JsonNode summary = read(SUMMARY, "OPERATOR", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0, "kg", "4", "本", "1");
        average(summary.path("unitAverages"), "kg", "4", "400", "100");
        JsonNode products = read(PRODUCTS, "OPERATOR", DAY, DAY);
        assertThat(products.size()).isEqualTo(1);
        assertThat(products.get(0).path("productName").asText()).isEqualTo(PRODUCT);
        breakdown(products.get(0).path("quantityBreakdown"), 0, 0, "本", "1");
        number(products.get(0), "totalAmount", "100");
    }

    @Test
    void onlyNonzeroHeadersWithoutAnyDetailsIncreaseMissingSlipsWithoutDuplicatingUnknownRows() throws Exception {
        purchase("CASH", "22", "2200");
        purchase("CASH", "-2", "-200");
        purchase("CASH", "0", "500");
        purchase("CASH", null, "600");
        long withZero = purchase("CASH", "9", "900");
        item(withZero, PRODUCT, "kg", "0", "0", "500");
        long withUnknown = purchase("CASH", "1", "100");
        item(withUnknown, PRODUCT, null, "0", "1", "100");

        JsonNode summary = read(SUMMARY, "ADMIN", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 2, "kg", "1");
        average(summary.path("unitAverages"), "kg", "1", "100", "100");
        excluded(summary.path("excludedAmounts"), "500", "0");
        JsonNode products = read(PRODUCTS, "ADMIN", DAY, DAY);
        assertThat(products.size()).isEqualTo(1);
        breakdown(products.get(0).path("quantityBreakdown"), 0, 0, "kg", "1");
        assertThat(products.get(0).path("count").asInt()).isEqualTo(2);
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("4100");
    }

    static Stream<Arguments> recordedPurchaseStates() {
        return Stream.of(
                Arguments.of("PURCHASE", "PRINTED"),
                Arguments.of("PURCHASE", "LEDGER_CONFIRMED"),
                Arguments.of("PURCHASE", "SAVED"),
                Arguments.of("PURCHASE", "VOID"),
                Arguments.of("PURCHASE", null),
                Arguments.of(null, "SAVED"),
                Arguments.of(null, "VOID"));
    }

    @ParameterizedTest(name = "recorded type={0}, status={1} keeps the ledger read scope")
    @MethodSource("recordedPurchaseStates")
    void existingPurchaseLedgerRowsAreReadWithoutAnAdditionalSlipStatusFilter(String type, String status)
            throws Exception {
        long slip = recorded(DAY, DAY.atTime(10, 0), type, status, "2", "200", "TRANSFER");
        item(slip, PRODUCT, "kg", "0", "2", "200");
        breakdown(read(SUMMARY, "ADMIN", DAY, DAY).path("quantityBreakdown"), 0, 0, "kg", "2");
        JsonNode products = read(PRODUCTS, "ADMIN", DAY, DAY);
        assertThat(products.size()).isEqualTo(1);
        breakdown(products.get(0).path("quantityBreakdown"), 0, 0, "kg", "2");
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("200");
        JsonNode daily = JSON.valueToTree(service.getLedgerDailyTotals(DAY, DAY));
        number(daily.get(0), "nonCashOut", "200");
        number(daily.get(0), "cashOut", "0");
    }

    @Test
    void residualSaleLedgerRowsAndPrintedPurchasesWithoutLedgerRowsAreExcluded() throws Exception {
        long sale = recorded(DAY, DAY.atStartOfDay(), "SALE", "LEDGER_CONFIRMED", "99", "9900", "CASH");
        item(sale, PRODUCT, "kg", "0", "99", "9900");
        long unrecorded = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "88", "8800");
        item(unrecorded, PRODUCT, "本", "0", "88", "8800");
        JsonNode summary = read(SUMMARY, "ADMIN", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0);
        excluded(summary.path("excludedAmounts"), "0", "0");
        assertThat(read(PRODUCTS, "ADMIN", DAY, DAY).isEmpty()).isTrue();
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("0");
        assertThat(ledgerMapper.existsBySlipId(sale)).as("the excluded residual remains available for repair").isTrue();
    }

    @Test
    void entryDateDefinesTheInclusiveRangeIndependentlyOfSlipTransactionDate() throws Exception {
        LocalDate last = DAY.plusDays(2);
        long first = recorded(DAY, DAY.minusYears(1).atStartOfDay(), "PURCHASE", "PRINTED", "2", "200", "CASH");
        item(first, PRODUCT, "kg", "0", "2", "200");
        long end = recorded(last, DAY.plusYears(1).atStartOfDay(), "PURCHASE", "SAVED", "3", "300", "MONTHLY");
        item(end, PRODUCT, "本", "0", "3", "300");
        for (LocalDate outside : List.of(DAY.minusDays(1), last.plusDays(1))) {
            long slip = recorded(outside, DAY.atStartOfDay(), "PURCHASE", "LEDGER_CONFIRMED", "90", "9000", "CASH");
            item(slip, PRODUCT, "台", "0", "90", "9000");
        }
        breakdown(read(SUMMARY, "OPERATOR", DAY, last).path("quantityBreakdown"), 0, 0, "kg", "2", "本", "3");
        JsonNode products = read(PRODUCTS, "OPERATOR", DAY, last);
        assertThat(products.size()).isEqualTo(2);
        assertThat(ledgerMapper.sumByDateRange(DAY, last)).isEqualByComparingTo("500");
        JsonNode daily = JSON.valueToTree(service.getLedgerDailyTotals(DAY, last));
        assertThat(daily.size()).isEqualTo(2);
        assertThat(daily.get(0).path("date").asText()).isEqualTo(DAY.toString());
        assertThat(daily.get(1).path("date").asText()).isEqualTo(last.toString());
    }

    @Test
    void netWeightNotGrossDeterminesQuantitiesAndNonpositiveUnitTotalsHaveNoAverage() throws Exception {
        long slip = purchase("CASH", "999", "9999");
        item(slip, PRODUCT, "kg", "0", "2", "100");
        item(slip, PRODUCT, "kg", "0", "-2", "50");
        item(slip, PRODUCT, "本", "0", "-3", "-300");
        item(slip, PRODUCT, "台", "90", "0", "20");
        item(slip, PRODUCT, "枚", "0", "8", "1");
        JsonNode summary = read(SUMMARY, "ADMIN", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0, "kg", "0", "本", "-3", "台", "0", "枚", "8");
        average(summary.path("unitAverages"), "kg", "0", "150", null);
        average(summary.path("unitAverages"), "本", "-3", "-300", null);
        average(summary.path("unitAverages"), "台", "0", "0", null);
        average(summary.path("unitAverages"), "枚", "8", "1", "0.13");
        excluded(summary.path("excludedAmounts"), "20", "0");
    }

    @Test
    void emptyLedgerReturnsExplicitEmptyQuantitiesAveragesAndZeroExcludedAmounts() throws Exception {
        JsonNode summary = read(SUMMARY, "ADMIN", DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0);
        assertThat(summary.path("unitAverages").isArray()).isTrue();
        assertThat(summary.path("unitAverages").isEmpty()).isTrue();
        excluded(summary.path("excludedAmounts"), "0", "0");
        assertThat(read(PRODUCTS, "ADMIN", DAY, DAY).isEmpty()).isTrue();
        assertThat(service.getLedgerDailyTotals(DAY, DAY)).isEmpty();
    }

    @ParameterizedTest(name = "{0} can read both ledger quantity contracts")
    @ValueSource(strings = {"ADMIN", "OPERATOR"})
    void bothOrdinarySignedRolesCanReadTheNewAndExistingEndpoints(String role) throws Exception {
        long slip = purchase("CASH", "3", "300");
        item(slip, PRODUCT, "本", "0", "3", "300");
        JsonNode summary = read(SUMMARY, role, DAY, DAY);
        breakdown(summary.path("quantityBreakdown"), 0, 0, "本", "3");
        average(summary.path("unitAverages"), "本", "3", "300", "100");
        JsonNode products = read(PRODUCTS, role, DAY, DAY);
        breakdown(products.get(0).path("quantityBreakdown"), 0, 0, "本", "3");
        assertThat(summary.path("quantityBreakdown").path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(summary.path("quantityBreakdown").path("missingDetailSlips").isIntegralNumber()).isTrue();
    }

    @Test
    void anonymousAndForgedRequestsCannotReadEitherLedgerQuantityEndpoint() throws Exception {
        for (String path : List.of(SUMMARY, PRODUCTS)) {
            mvc.perform(dates(get(path).contextPath("/api"), DAY, DAY)).andExpect(status().isUnauthorized());
            mvc.perform(dates(get(path).contextPath("/api").header("Authorization", "Bearer forged"), DAY, DAY))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Test
    void realUniqueLedgerSlipConstraintPreventsDetailMultiplication() throws Exception {
        try (PreparedStatement statement = session.getConnection().prepareStatement(
                "SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid='cash_ledger_entries'::regclass "
                        + "AND conname='uk_ledger_slip' AND contype='u'");
             ResultSet result = statement.executeQuery()) {
            assertThat(result.next()).isTrue();
            assertThat(result.getString(1)).isEqualTo("UNIQUE (slip_id)");
            assertThat(result.next()).isFalse();
        }
        long slip = purchase("CASH", "2", "200");
        item(slip, PRODUCT, "kg", "0", "2", "200");
        Savepoint savepoint = session.getConnection().setSavepoint("before_duplicate_ledger");
        SQLException failure = assertThrows(SQLException.class, () -> entry(slip, DAY, "9999", "CASH"));
        assertThat(failure.getSQLState()).isEqualTo("23505");
        session.getConnection().rollback(savepoint);
        session.clearCache();
        breakdown(read(SUMMARY, "ADMIN", DAY, DAY).path("quantityBreakdown"), 0, 0, "kg", "2");
        assertThat(ledgerMapper.sumByDateRange(DAY, DAY)).isEqualByComparingTo("200");
    }

    @Test
    void bothPendingListsUseTheConfiguredPrintedAtFloorWithInclusiveBoundary() throws Exception {
        LocalDateTime floor = LocalDate.of(2026, 6, 15).atStartOfDay();
        org.springframework.test.util.ReflectionTestUtils.setField(service, "pendingFloorDate", "2026-06-15");
        long customer = insertId("INSERT INTO customers(name,is_sales_partner) VALUES (?,TRUE) RETURNING id", "未記入境界・買主");
        List<Long> slips = new ArrayList<>();
        for (LocalDateTime printedAt : List.of(floor.minusSeconds(1), floor, floor.plusSeconds(1))) {
            long id = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
            execute("UPDATE slips SET customer_id=?,printed_at=?,payment_method='MONTHLY' WHERE id=?",
                    customer, printedAt, id);
            slips.add(id);
        }
        String before = databaseState();
        List<Long> expected = List.of(slips.get(1), slips.get(2));
        assertThat(service.getUnconfirmedSalesPartnerPurchases().stream().map(row -> row.getSlipId()).toList())
                .containsExactlyElementsOf(expected);
        assertThat(service.getLedgerPendingPrinted(false).stream().map(row -> row.getId()).toList())
                .containsExactlyElementsOf(expected);
        assertThat(service.getLedgerPendingPrinted(true).stream().map(row -> row.getId()).toList())
                .containsExactlyElementsOf(expected);
        assertThat(databaseState()).isEqualTo(before);
    }

    @Test
    void pendingListExcludesTestSlipsAndReturnsTransactionDate() throws Exception {
        org.springframework.test.util.ReflectionTestUtils.setField(service, "pendingFloorDate", "2026-06-15");
        long real = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
        long test = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
        for (long id : List.of(real, test)) {
            execute("UPDATE slips SET printed_at=? WHERE id=?", LocalDate.of(2026, 7, 1).atStartOfDay(), id);
        }
        execute("UPDATE slips SET is_test=TRUE WHERE id=?", test);
        var rows = service.getLedgerPendingPrinted(false).stream()
                .collect(java.util.stream.Collectors.toMap(r -> r.getId(), r -> r));
        assertThat(rows).containsKey(real).doesNotContainKey(test);
        assertThat(rows.get(real).getTransactionDate().toLocalDate()).isEqualTo(DAY);
    }

    @Test
    void pendingListMarksOnlySlipsCreatedByExcelSyncAsFromExcel() throws Exception {
        LocalDateTime floor = LocalDate.of(2026, 6, 15).atStartOfDay();
        org.springframework.test.util.ReflectionTestUtils.setField(service, "pendingFloorDate", "2026-06-15");
        long fromExcel = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
        long fromWeb = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
        long otherLog = slip(DAY.atStartOfDay(), "PURCHASE", "PRINTED", "1", "100");
        for (long id : List.of(fromExcel, fromWeb, otherLog)) {
            execute("UPDATE slips SET printed_at=? WHERE id=?", floor.plusDays(1), id);
        }
        // Excel 同期の CREATED／別 source の CREATED／Excel 同期でも CREATED でない行（更新のみ）
        execute("INSERT INTO vba_sync_logs(slip_no,slip_id,status,source) SELECT slip_no,id,'CREATED','excel-vba' FROM slips WHERE id=?", fromExcel);
        execute("INSERT INTO vba_sync_logs(slip_no,slip_id,status,source) SELECT slip_no,id,'CREATED','slip-recovery' FROM slips WHERE id=?", otherLog);
        execute("INSERT INTO vba_sync_logs(slip_no,slip_id,status,source) SELECT slip_no,id,'UPDATED','excel-vba' FROM slips WHERE id=?", otherLog);
        var rows = service.getLedgerPendingPrinted(false).stream()
                .collect(java.util.stream.Collectors.toMap(r -> r.getId(), r -> r.getFromExcel()));
        assertThat(rows.get(fromExcel)).isTrue();
        assertThat(rows.get(fromWeb)).isFalse();
        assertThat(rows.get(otherLog)).isFalse();
    }

    private JsonNode read(String path, String role, LocalDate from, LocalDate to) throws Exception {
        String token = JWT.generateToken(7L, "帳簿数量検証", role, 1L);
        return JSON.readTree(mvc.perform(dates(get(path).contextPath("/api")
                        .header("Authorization", "Bearer " + token), from, to))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    private MockHttpServletRequestBuilder dates(MockHttpServletRequestBuilder request, LocalDate from, LocalDate to) {
        return request.param("dateFrom", from.toString()).param("dateTo", to.toString());
    }

    private JsonNode legacyProduct(JsonNode rows, String name, String unit) {
        for (JsonNode row : rows) {
            if (name.equals(row.path("productName").asText()) && unit.equals(row.path("unit").asText())) return row;
        }
        throw new AssertionError("Missing legacy product/unit: " + name + "/" + unit + " in " + rows);
    }

    private JsonNode unitRow(JsonNode rows, String unit) {
        assertThat(rows.isArray()).isTrue();
        for (JsonNode row : rows) if (unit.equals(row.path("unit").asText())) return row;
        throw new AssertionError("Missing unit " + unit + " in " + rows);
    }

    private void number(JsonNode row, String field, String expected) {
        assertThat(row.path(field).isNumber()).as("%s is a JSON number", field).isTrue();
        assertThat(row.path(field).decimalValue()).as(field).isEqualByComparingTo(expected);
    }

    private void missing(JsonNode row, String field) {
        JsonNode value = row.path(field);
        assertThat(value.isMissingNode() || value.isNull()).as("%s remains null or omitted", field).isTrue();
    }

    private void breakdown(JsonNode actual, long unknown, long missing, String... unitAmounts) {
        assertThat(actual.isObject()).isTrue();
        assertThat(actual.path("unknownUnitRows").isIntegralNumber()).isTrue();
        assertThat(actual.path("unknownUnitRows").asLong()).isEqualTo(unknown);
        assertThat(actual.path("missingDetailSlips").isIntegralNumber()).isTrue();
        assertThat(actual.path("missingDetailSlips").asLong()).isEqualTo(missing);
        JsonNode quantities = actual.path("quantities");
        assertThat(quantities.isArray()).isTrue();
        assertThat(quantities.size()).isEqualTo(unitAmounts.length / 2);
        for (int i = 0; i < unitAmounts.length; i += 2) number(unitRow(quantities, unitAmounts[i]), "quantity", unitAmounts[i + 1]);
    }

    private void average(JsonNode rows, String unit, String quantity, String amount, String average) {
        JsonNode row = unitRow(rows, unit);
        number(row, "quantity", quantity);
        number(row, "amountWithQuantity", amount);
        if (average == null) missing(row, "avgUnitPrice");
        else number(row, "avgUnitPrice", average);
    }

    private void excluded(JsonNode actual, String zero, String unknown) {
        assertThat(actual.isObject()).isTrue();
        number(actual, "zeroQuantityAmount", zero);
        number(actual, "unknownUnitAmount", unknown);
    }

    private List<Long> ids(JsonNode values) {
        List<Long> ids = new ArrayList<>();
        values.forEach(value -> ids.add(value.asLong()));
        return ids;
    }

    private long purchase(String method, String headerWeight, String amount) throws Exception {
        return recorded(DAY, DAY.atTime(10, 0), "PURCHASE", "LEDGER_CONFIRMED", headerWeight, amount, method);
    }

    private long recorded(LocalDate entryDate, LocalDateTime transactionDate, String type, String status,
                          String headerWeight, String amount, String method) throws Exception {
        long slip = slip(transactionDate, type, status, headerWeight, amount);
        entry(slip, entryDate, amount, method);
        return slip;
    }

    private long slip(LocalDateTime transactionDate, String type, String status, String headerWeight, String amount)
            throws Exception {
        return insertId("INSERT INTO slips(slip_no,transaction_date,slip_type,status,total_net_weight,total_amount,customer_name) "
                        + "VALUES (?,?,?,?,?,?,?) RETURNING id", ++slipNumber, transactionDate, type, status,
                decimal(headerWeight), decimal(amount), "帳簿数量回帰・顧客");
    }

    private void entry(long slip, LocalDate date, String amount, String method) throws Exception {
        execute("INSERT INTO cash_ledger_entries(entry_date,slip_id,slip_no,customer_name,amount,payment_method) "
                + "SELECT ?,s.id,s.slip_no,s.customer_name,?,? FROM slips s WHERE s.id=?", date, decimal(amount), method, slip);
    }

    private void item(long slip, String name, String unit, String gross, String net, String amount) throws Exception {
        item(slip, null, name, unit, gross, net, amount);
    }

    private void item(long slip, Long master, String name, String unit, String gross, String net, String amount)
            throws Exception {
        execute("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,category,unit,gross_weight,net_weight,amount) "
                        + "VALUES (?,?,?,?,?,?,?,?,?)", slip, lineNumbers.merge(slip, 1, Integer::sum), master, name,
                "帳簿数量回帰・記録時分類", unit, decimal(gross), decimal(net), decimal(amount));
    }

    private BigDecimal decimal(String number) {
        return number == null ? null : new BigDecimal(number);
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
