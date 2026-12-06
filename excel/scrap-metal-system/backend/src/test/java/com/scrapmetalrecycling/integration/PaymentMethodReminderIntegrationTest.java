package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.scrapmetalrecycling.config.GlobalExceptionHandler;
import com.scrapmetalrecycling.config.JwtAuthFilter;
import com.scrapmetalrecycling.config.RoleAuthInterceptor;
import com.scrapmetalrecycling.controller.PaymentMethodReminderController;
import com.scrapmetalrecycling.config.MybatisPlusConfig;
import com.baomidou.mybatisplus.core.MybatisConfiguration;
import com.baomidou.mybatisplus.core.MybatisSqlSessionFactoryBuilder;
import com.scrapmetalrecycling.mapper.OperatorMapper;
import com.scrapmetalrecycling.mapper.OperatorCapabilityMapper;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import com.scrapmetalrecycling.service.CurrentActorService;
import com.scrapmetalrecycling.service.PaymentMethodReminderService;
import com.scrapmetalrecycling.util.JwtUtil;
import org.flywaydb.core.Flyway;
import org.apache.ibatis.mapping.Environment;
import org.mybatis.spring.SqlSessionTemplate;
import org.mybatis.spring.transaction.SpringManagedTransactionFactory;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.converter.json.MappingJackson2HttpMessageConverter;
import org.springframework.aop.framework.ProxyFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.datasource.SimpleDriverDataSource;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.annotation.AnnotationTransactionAttributeSource;
import org.springframework.transaction.interceptor.TransactionInterceptor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.time.LocalDateTime;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;

/** Signed JWT and real Flyway/PG fixtures; no browser, scheduler or existing customer data. */
@Testcontainers(disabledWithoutDocker = true)
class PaymentMethodReminderIntegrationTest {
    private static final ObjectMapper JSON = new ObjectMapper().findAndRegisterModules()
            .disable(SerializationFeature.WRITE_DATES_AS_TIMESTAMPS)
            .setSerializationInclusion(JsonInclude.Include.NON_NULL); // 本アプリの Jackson 設定
    private static final JwtUtil JWT = new JwtUtil("payment-reminder-test-only-0123456789abcdef0123456789", 3_600_000L);
    private static final LocalDateTime TODAY = LocalDateTime.of(2026, 10, 2, 12, 0);

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.empty("postgres:15-alpine")
            .withDatabaseName("payment_reminder_test").withUsername("test").withPassword("test");
    private static DataSource source;
    private static JdbcTemplate jdbc;
    private static SqlSessionTemplate sessions;
    private static DataSourceTransactionManager transactions;
    private static int sequence;
    private MockMvc mvc;
    private long customerId;
    private long operatorId;

    @BeforeAll
    static void migrate() throws Exception {
        source = new SimpleDriverDataSource(new org.postgresql.Driver(),
                POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        Flyway.configure().dataSource(source).locations("classpath:db/migration").load().migrate();
        jdbc = new JdbcTemplate(source);
        transactions = new DataSourceTransactionManager(source);
        MybatisConfiguration configuration = new MybatisConfiguration();
        configuration.setMapUnderscoreToCamelCase(true);
        configuration.setEnvironment(new Environment("payment-reminder-test", new SpringManagedTransactionFactory(), source));
        configuration.addInterceptor(new MybatisPlusConfig().mybatisPlusInterceptor());
        configuration.addMapper(OperatorMapper.class);
        configuration.addMapper(OperatorCapabilityMapper.class);
        sessions = new SqlSessionTemplate(new MybatisSqlSessionFactoryBuilder().build(configuration));
    }

    @BeforeEach
    void fixturesAndHttp() {
        customerId = customer("MONTHLY");
        operatorId = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active) "
                + "VALUES ('合成操作員',?,'OPERATOR',true) RETURNING id", Long.class,
                "payment-reminder-" + ++sequence);
        AuthService auth = mock(AuthService.class);
        AuthTokenEpochService epoch = mock(AuthTokenEpochService.class);
        when(auth.getJwtUtil()).thenReturn(JWT);
        when(epoch.currentFresh()).thenReturn(1L);
        var reminders = transactional(new PaymentMethodReminderService(jdbc, clock()));
        var actors = new CurrentActorService(sessions.getMapper(OperatorMapper.class), sessions.getMapper(OperatorCapabilityMapper.class));
        mvc = MockMvcBuilders.standaloneSetup(new PaymentMethodReminderController(reminders, actors))
                .addInterceptors(new JwtAuthFilter(auth, epoch, true, "", false, "", ""), new RoleAuthInterceptor())
                .setMessageConverters(new MappingJackson2HttpMessageConverter(JSON))
                .setControllerAdvice(new GlobalExceptionHandler()).build();
    }

    private static Clock clock() {
        return Clock.fixed(Instant.parse("2026-10-02T03:00:00Z"), ZoneId.of("Asia/Tokyo"));
    }

    @SuppressWarnings("unchecked")
    private static <T> T transactional(T target) {
        ProxyFactory proxy = new ProxyFactory(target);
        proxy.setProxyTargetClass(true);
        TransactionInterceptor advice = new TransactionInterceptor();
        advice.setTransactionManager(transactions);
        advice.setTransactionAttributeSource(new AnnotationTransactionAttributeSource());
        proxy.addAdvice(advice);
        return (T) proxy.getProxy();
    }

    @Test
    void explicitMasterTakesPriorityButOnlyValidSamePartyPostedHistoryIsCounted() throws Exception {
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "SAVED", "MONTHLY", false, TODAY, null, null);
        long unposted = slip(customerId, "PURCHASE", "PRINTED", "MONTHLY", false, TODAY, null, null);
        jdbc.update("UPDATE slips SET ledger_confirmed_at=? WHERE id=?", TODAY, unposted); // 取消後に残った旧時刻
        slip(customerId, "PURCHASE", "VOID", "TRANSFER", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", true, TODAY, null, null);
        slip(customerId, "SALE", "PRINTED", "CASH", false, TODAY, TODAY, null);
        slip(customer(null), "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, null);
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("customerId").asLong()).isEqualTo(customerId);
        assertThat(body.path("slipType").asText()).isEqualTo("PURCHASE");
        assertThat(body.path("masterMethod").asText()).isEqualTo("MONTHLY");
        assertThat(body.path("recommendedMethod").asText()).isEqualTo("MONTHLY");
        assertThat(body.path("recommendationSource").asText()).isEqualTo("MASTER");
        assertThat(body.path("history").path("transactionCount").asInt()).isEqualTo(1);
        assertThat(body.path("history").path("counts").get(0).path("paymentMethod").asText()).isEqualTo("CASH");
        assertThat(body.toString()).doesNotContain("合成公司", "phone", "customerName", "totalAmount");
    }

    @Test
    void unsetMasterIsNotCashConfigurationAndHistoryCannotInventRecommendation() throws Exception {
        jdbc.update("UPDATE customers SET default_payment_method=NULL WHERE id=?", customerId);
        for (int i = 0; i < 5; i++) {
            long id = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, null);
            jdbc.update("UPDATE slips SET client_request_key=? WHERE id=?", "web-save-only-" + id, id);
        }
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("masterMethod").isNull()).isTrue();
        assertThat(body.path("masterApplicable").asBoolean()).isFalse();
        assertThat(body.path("recommendedMethod").isNull()).isTrue();
        assertThat(body.path("recommendationSource").isNull()).isTrue();
        assertThat(body.path("history").path("transactionCount").asInt()).isEqualTo(5);
        assertThat(body.path("limitations").toString()).contains("PAYMENT_CHOICE_PROVENANCE_UNAVAILABLE");
    }

    @Test
    void legacyNullTypeIsPurchaseForRootAndContinuationButNeverSale() throws Exception {
        long nullHead = slip(customerId, null, "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, null, "LEDGER_CONFIRMED", "CASH", false, TODAY, null, nullHead);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, nullHead);
        long explicitHead = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, null);
        slip(customerId, null, "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, explicitHead);
        long nullMonthly = slip(customerId, null, "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, nullMonthly);
        slip(customerId, null, "SAVED", "CASH", false, TODAY, null, null);
        slip(customerId, null, "PRINTED", "CASH", false, TODAY, TODAY, null); // 未記帳。時刻で販売に化けない
        slip(customerId, null, "LEDGER_CONFIRMED", "CASH", true, TODAY, null, null);
        slip(customerId, null, "VOID", "CASH", false, TODAY, null, null);
        slip(customerId, "SALE", "SAVED", "CASH", false, TODAY, TODAY, null);

        JsonNode purchase = read(customerId, "PURCHASE");
        assertThat(purchase.path("history").path("transactionCount").asInt()).isEqualTo(3);
        assertThat(purchase.path("history").path("unknownTransactionCount").asInt()).isZero();
        assertThat(count(purchase, "CASH")).isEqualTo(1);
        assertThat(count(purchase, "TRANSFER")).isEqualTo(1);
        assertThat(count(purchase, "MONTHLY")).isEqualTo(1);
        JsonNode sale = read(customerId, "SALE");
        assertThat(sale.path("history").path("transactionCount").asInt()).isEqualTo(1);
        assertThat(count(sale, "CASH")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT slip_type FROM slips WHERE id=?", String.class, nullHead)).isNull();
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, nullHead)).isEqualTo("LEDGER_CONFIRMED");
        assertThat(jdbc.queryForObject("SELECT payment_method FROM slips WHERE id=?", String.class, nullHead)).isEqualTo("CASH");
    }

    @Test
    void nullTypeWithExplicitSaleContinuationRemainsUnknownInsteadOfMergingTradeTypes() throws Exception {
        long head = slip(customerId, null, "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "SALE", "SAVED", "CASH", false, TODAY, TODAY, head);
        JsonNode purchase = read(customerId, "PURCHASE");
        assertThat(purchase.path("history").path("transactionCount").asInt()).isEqualTo(1);
        assertThat(purchase.path("history").path("unknownTransactionCount").asInt()).isEqualTo(1);
        assertThat(count(purchase, "CASH")).isZero();
        assertThat(read(customerId, "SALE").path("history").path("transactionCount").asInt()).isZero();
    }

    @Test
    void legacyNullMethodStaysUnknownAndIsNeverDefaultedToCash() {
        // Current V7 rejects NULL methods. Exercise defensive legacy behavior only in this
        // disposable PG transaction, then roll back both the fixture and temporary DDL.
        new org.springframework.transaction.support.TransactionTemplate(transactions).executeWithoutResult(status -> {
            status.setRollbackOnly();
            jdbc.execute("ALTER TABLE slips ALTER COLUMN payment_method DROP NOT NULL");
            slip(customerId, null, "LEDGER_CONFIRMED", null, false, TODAY, null, null);
            try {
                JsonNode purchase = read(customerId, "PURCHASE");
                assertThat(purchase.path("history").path("transactionCount").asInt()).isEqualTo(1);
                assertThat(purchase.path("history").path("unknownTransactionCount").asInt()).isEqualTo(1);
                assertThat(count(purchase, "CASH")).isZero();
            } catch (Exception e) { throw new IllegalStateException(e); }
        });
        assertThat(jdbc.queryForObject("SELECT is_nullable FROM information_schema.columns "
                + "WHERE table_schema='public' AND table_name='slips' AND column_name='payment_method'", String.class)).isEqualTo("NO");
    }

    @ParameterizedTest
    @CsvSource({"CASH,PURCHASE,true", "TRANSFER,PURCHASE,true", "CASH,SALE,true", "TRANSFER,SALE,false"})
    void onlySupportedExplicitMasterSettingsAreApplicable(String method, String type, boolean applicable) throws Exception {
        jdbc.update("UPDATE customers SET default_payment_method=? WHERE id=?", method, customerId);
        JsonNode body = read(customerId, type);
        assertThat(body.path("masterMethod").asText()).isEqualTo(method);
        assertThat(body.path("masterApplicable").asBoolean()).isEqualTo(applicable);
        if (applicable) assertThat(body.path("recommendedMethod").asText()).isEqualTo(method);
        else assertThat(body.path("recommendedMethod").isNull()).isTrue();
        assertThat(body.path("history").path("transactionCount").asInt()).isZero();
    }

    @Test
    void saleUsesPostingAuthorityAndDoesNotRecommendPurchaseOnlyMasterMethod() throws Exception {
        slip(customerId, "SALE", "SAVED", "CASH", false, TODAY, TODAY, null); // 計上済、未印刷
        slip(customerId, "SALE", "PRINTED", "CASH", false, TODAY, null, null); // 印刷だけ、未計上
        slip(customerId, "SALE", "VOID", "CASH", false, TODAY, TODAY, null);
        slip(customerId, "SALE", "PRINTED", "MONTHLY", false, TODAY, TODAY, null); // 不整合な過去行
        JsonNode body = read(customerId, "SALE");
        assertThat(body.path("recommendedMethod").isNull()).isTrue();
        assertThat(body.path("masterApplicable").asBoolean()).isFalse();
        assertThat(body.path("limitations").toString()).contains("MASTER_NOT_APPLICABLE_TO_SALE");
        assertThat(body.path("history").path("transactionCount").asInt()).isEqualTo(2);
        assertThat(body.path("history").path("unknownTransactionCount").asInt()).isEqualTo(1);
        assertThat(count(body, "CASH")).isEqualTo(1);
    }

    @Test
    void continuationCountsOneTransactionAndMixedOrIncompleteBundlesStayUnknown() throws Exception {
        long first = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, first);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, first);
        slip(customerId, "PURCHASE", "VOID", "CASH", false, TODAY, null, first); // 減行で作廃した余り
        long mixed = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, mixed);
        long incomplete = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "SAVED", "CASH", false, TODAY, null, incomplete);
        long wrongParty = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customer(null), "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, wrongParty);
        long mixedTest = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", true, TODAY, null, mixedTest);
        long mixedType = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        slip(customerId, "SALE", "PRINTED", "CASH", false, TODAY, TODAY, mixedType);
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("history").path("transactionCount").asInt()).isEqualTo(6);
        assertThat(body.path("history").path("unknownTransactionCount").asInt()).isEqualTo(5);
        assertThat(count(body, "TRANSFER")).isEqualTo(1);
        assertThat(count(body, "CASH")).isZero();
    }

    @Test
    void ninetyDayWindowIncludesBothDatesButNotAdjacentDays() throws Exception {
        var from = TODAY.toLocalDate().minusDays(89).atStartOfDay();
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, from, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, from.minusSeconds(1), null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY.toLocalDate().atTime(23, 59, 59), null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY.toLocalDate().plusDays(1).atStartOfDay(), null, null);
        JsonNode history = read(customerId, "PURCHASE").path("history");
        assertThat(history.path("dateFrom").asText()).isEqualTo(from.toLocalDate().toString());
        assertThat(history.path("dateTo").asText()).isEqualTo("2026-10-02");
        assertThat(history.path("timeZone").asText()).isEqualTo("Asia/Tokyo");
        assertThat(history.path("transactionCount").asInt()).isEqualTo(2);
        assertThat(history.path("latestTransactionAt").asText()).startsWith("2026-10-02T23:59:59");
    }

    @ParameterizedTest
    @ValueSource(ints = {99, 100})
    void capUsesLatestHundredTransactionsAndExplicitlyReportsTruncation(int recentCount) throws Exception {
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY.minusDays(1), null, null);
        for (int i = 0; i < recentCount; i++) slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, null);
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("history").path("limit").asInt()).isEqualTo(100);
        assertThat(body.path("history").path("truncated").asBoolean()).isEqualTo(recentCount == 100);
        assertThat(body.path("history").path("transactionCount").asInt()).isEqualTo(100);
        assertThat(count(body, "MONTHLY")).isEqualTo(recentCount);
        assertThat(count(body, "CASH")).isEqualTo(recentCount == 100 ? 0 : 1);
        if (recentCount == 100) assertThat(body.path("limitations").toString()).contains("HISTORY_LIMIT_REACHED");
    }

    @Test
    void mergedHistoryAbstainsAndArchivedIdNeverSilentlyRedirects() throws Exception {
        long former = customer("TRANSFER");
        long oldSlip = slip(former, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, null);
        jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", customerId, former);
        jdbc.update("UPDATE slips SET customer_id=? WHERE id=?", customerId, oldSlip);
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("recommendedMethod").asText()).isEqualTo("MONTHLY");
        assertThat(body.path("history").path("available").asBoolean()).isFalse();
        assertThat(body.path("history").path("counts").isEmpty()).isTrue();
        assertThat(body.path("limitations").toString()).contains("MERGED_HISTORY_UNATTRIBUTABLE");
        request(former, "PURCHASE", "OPERATOR").andExpect(status().isConflict());
    }

    @Test
    void invalidRecordedMethodsAreUnknownAndLegacyMirrorCannotOverrideAuthoritativeMethod() throws Exception {
        jdbc.update("UPDATE customers SET default_payment_method='OTHER' WHERE id=?", customerId);
        long transfer = slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", false, TODAY, null, null);
        jdbc.update("UPDATE slips SET payment_type='CASH' WHERE id=?", transfer);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "PAY_LATER", false, TODAY, null, null);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "OTHER", false, TODAY, null, null);
        JsonNode body = read(customerId, "PURCHASE");
        assertThat(body.path("masterApplicable").asBoolean()).isFalse();
        assertThat(body.path("recommendedMethod").isNull()).isTrue();
        assertThat(count(body, "TRANSFER")).isEqualTo(1);
        assertThat(count(body, "PAY_LATER")).isEqualTo(1);
        assertThat(count(body, "CASH")).isZero();
        assertThat(body.path("history").path("unknownTransactionCount").asInt()).isEqualTo(1);
        assertThat(body.path("limitations").toString()).contains("PAYMENT_TYPE_MISMATCH", "INVALID_MASTER_METHOD");
    }

    @Test
    void noHistoryAndTestPartyReturnTruthfulEmptyScopeWithoutWrites() throws Exception {
        jdbc.update("UPDATE customers SET default_payment_method=NULL WHERE id=?", customerId);
        String before = jdbc.queryForObject("SELECT row_to_json(c)::text FROM customers c WHERE id=?", String.class, customerId);
        JsonNode empty = read(customerId, "PURCHASE");
        assertThat(empty.path("recommendedMethod").isNull()).isTrue();
        assertThat(empty.path("history").path("available").asBoolean()).isTrue();
        assertThat(empty.path("history").path("transactionCount").asInt()).isZero();
        assertThat(empty.path("history").path("truncated").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("SELECT row_to_json(c)::text FROM customers c WHERE id=?", String.class, customerId)).isEqualTo(before);
        jdbc.update("UPDATE customers SET default_payment_method='MONTHLY',is_test=true WHERE id=?", customerId);
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "MONTHLY", false, TODAY, null, null);
        JsonNode test = read(customerId, "PURCHASE");
        assertThat(test.path("recommendedMethod").isNull()).isTrue();
        assertThat(test.path("history").path("available").asBoolean()).isFalse();
        assertThat(test.path("limitations").toString()).contains("TEST_CUSTOMER_EXCLUDED");
    }

    @ParameterizedTest
    @CsvSource({"ADMIN,ADMIN,200", "OPERATOR,OPERATOR,200", "FIELD_OPERATOR,FIELD_OPERATOR,403", "ADMIN,FIELD_OPERATOR,403"})
    void permissionsCheckBothSignedRoleAndCurrentDatabaseRole(String jwtRole, String databaseRole, int expected) throws Exception {
        jdbc.update("UPDATE operators SET role=? WHERE id=?", databaseRole, operatorId);
        request(customerId, "PURCHASE", jwtRole).andExpect(status().is(expected));
    }

    @Test
    void staleDisabledTokenMissingAuthenticationAndInvalidScopeAreRejected() throws Exception {
        request(-1, "PURCHASE", "OPERATOR").andExpect(status().isBadRequest());
        request(customerId, "purchase", "OPERATOR").andExpect(status().isBadRequest());
        request(Long.MAX_VALUE, "PURCHASE", "OPERATOR").andExpect(status().isNotFound());
        mvc.perform(get("/api/customers/" + customerId + "/payment-method-reminder").contextPath("/api")
                .header("Authorization", "Bearer " + JWT.generateToken(operatorId, "旧名", "OPERATOR", 1L)))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/customers/" + customerId + "/payment-method-reminder").contextPath("/api")
                .param("slipType", "PURCHASE")).andExpect(status().isUnauthorized());
        jdbc.update("UPDATE operators SET active=false WHERE id=?", operatorId);
        request(customerId, "PURCHASE", "OPERATOR").andExpect(status().isForbidden());
    }

    @Test
    void concurrentMergeCannotCombineOldMasterWithNewOwnerHistory() throws Exception {
        slip(customerId, "PURCHASE", "LEDGER_CONFIRMED", "CASH", false, TODAY, null, null);
        long target = customer("TRANSFER");
        var masterRead = new CountDownLatch(1);
        var mergeCommitted = new CountDownLatch(1);
        JdbcTemplate blocking = new JdbcTemplate(source) {
            @Override
            public <T> java.util.List<T> query(String sql, RowMapper<T> mapper, Object... args) {
                var rows = super.query(sql, mapper, args);
                if (sql.contains("SELECT c.default_payment_method")) {
                    masterRead.countDown();
                    try { assertThat(mergeCommitted.await(5, TimeUnit.SECONDS)).isTrue(); }
                    catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException(e); }
                }
                return rows;
            }
        };
        var reading = transactional(new PaymentMethodReminderService(blocking, clock()));
        try (var executor = Executors.newSingleThreadExecutor()) {
            var future = executor.submit(() -> reading.read(customerId, "PURCHASE"));
            try {
                assertThat(masterRead.await(5, TimeUnit.SECONDS)).isTrue();
                new org.springframework.transaction.support.TransactionTemplate(transactions).executeWithoutResult(status -> {
                    jdbc.update("UPDATE customers SET merged_into_customer_id=? WHERE id=?", target, customerId);
                    jdbc.update("UPDATE slips SET customer_id=? WHERE customer_id=?", target, customerId);
                });
            } finally { mergeCommitted.countDown(); }
            var response = future.get(5, TimeUnit.SECONDS);
            assertThat(response.customerId()).isEqualTo(customerId);
            assertThat(response.masterMethod()).isEqualTo("MONTHLY");
            assertThat(response.history().transactionCount()).isEqualTo(1);
            assertThat(response.history().counts().getFirst().paymentMethod()).isEqualTo("CASH");
        }
        request(customerId, "PURCHASE", "OPERATOR").andExpect(status().isConflict());
    }

    private static int count(JsonNode body, String method) {
        for (JsonNode entry : body.path("history").path("counts")) {
            if (method.equals(entry.path("paymentMethod").asText())) return entry.path("transactionCount").asInt();
        }
        return 0;
    }

    private static long customer(String method) {
        return jdbc.queryForObject("INSERT INTO customers(name,customer_kind,default_payment_method) "
                + "VALUES ('合成公司','CORPORATE',?) RETURNING id", Long.class, method);
    }

    private static long slip(long party, String type, String state, String method, boolean test,
                             LocalDateTime date, LocalDateTime saleConfirmed, Long continuation) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,customer_id,slip_type,status,payment_method,is_test,"
                        + "transaction_date,sale_confirmed_at,continuation_of_slip_id) VALUES (?,?,?,?,?,?,?,?,?) RETURNING id",
                Long.class, 800000 + ++sequence, party, type, state, method, test, date, saleConfirmed, continuation);
    }

    private JsonNode read(long id, String type) throws Exception {
        return JSON.readTree(request(id, type, "OPERATOR")
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString());
    }

    private org.springframework.test.web.servlet.ResultActions request(long id, String type, String role) throws Exception {
        return mvc.perform(get("/api/customers/" + id + "/payment-method-reminder")
                        .contextPath("/api").param("slipType", type)
                        .header("Authorization", "Bearer " + JWT.generateToken(operatorId, "旧名", role, 1L)));
    }
}
