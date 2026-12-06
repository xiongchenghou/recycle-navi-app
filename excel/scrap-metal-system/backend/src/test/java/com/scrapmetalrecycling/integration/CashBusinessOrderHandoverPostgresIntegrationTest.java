package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.VbaSyncResultDTO;
import com.scrapmetalrecycling.mapper.CashClosingRepository;
import com.scrapmetalrecycling.service.CashControlException;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.LocalDate;
import java.time.Instant;
import java.time.ZoneOffset;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-business-order-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(CashBusinessOrderHandoverPostgresIntegrationTest.NoonClock.class)
class CashBusinessOrderHandoverPostgresIntegrationTest {

    /**
     * 🔴 試験の「今日」と現金の門を同じ時計から取る（2026-10-22 CI 赤の再発防止・{@link FixedBusinessDayClock} と同じ理由）。
     *
     * <p>ただしこの類は {@link FixedBusinessDayClock} の「過去の固定日」を使えない: Web 開単
     * （{@code SlipService.create}）は取引日を注入の Clock ではなく壁時計で付けるので、時計を別の日へ止めると
     * WEB_CREATE だけ門の日と食い違う。だから<b>この類を読み込んだ日の JST 正午</b>に止める ——
     * 試験と門は常に同じ瞬間を読み、壁時計との差は「実行中に 0 時を跨ぐか」だけになる。</p>
     */
    @TestConfiguration
    static class NoonClock {
        static final LocalDate TODAY = LocalDate.now(JstBusinessDate.ZONE);
        static final Instant NOW = TODAY.atTime(12, 0).atZone(JstBusinessDate.ZONE).toInstant();

        @Bean
        @Primary
        Clock noonClock() {
            return Clock.fixed(NOW, ZoneOffset.UTC);
        }
    }

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_business_order")
            .withUsername("postgres")
            .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired
    MockMvc mvc;

    @Autowired
    JdbcTemplate jdbc;

    @Autowired
    PlatformTransactionManager transactionManager;

    @Autowired
    ObjectMapper objectMapper;

    @Autowired
    SlipService slipService;

    @Autowired
    CashClosingRepository cashClosingRepository;

    @ParameterizedTest(name = "closed period rejects outstanding mutation path {0}")
    @EnumSource(OutstandingMutationPath.class)
    void everyOutstandingMutationPathUsesTheClosedPeriodGuardBeforeItsFirstSideEffect(
            OutstandingMutationPath path) {
        LocalDate today = NoonClock.TODAY;
        prepareBlockedOperationalDay(today);
        int slipNo = 731000 + path.ordinal();
        Long slipId = prepareMutationSubject(path, slipNo, today);
        MutationSnapshot before = mutationSnapshot(slipId);

        Throwable failure = org.assertj.core.api.Assertions.catchThrowable(
                () -> invokeMutation(path, slipId, slipNo, today));

        assertThat(failure).isInstanceOf(CashControlException.class);
        assertThat(((CashControlException) failure).status().value()).isEqualTo(409);
        assertThat(((CashControlException) failure).code()).isEqualTo("CASH_ORDER_CLOSE_LOCKED");
        assertThat(mutationSnapshot(slipId)).isEqualTo(before);
    }

    @Test
    void vbaDateMovePreservesPerRowErrorTransportAndLeavesTheOldGraphUntouched() {
        LocalDate today = NoonClock.TODAY;
        prepareBlockedOperationalDay(today);
        int slipNo = 731100;
        long slipId = insertMutationSlip(slipNo, today, "PURCHASE", "PRINTED", "CASH", 1000,
                "Task8 VBA old item");
        MutationSnapshot before = mutationSnapshot(slipId);
        CreateSlipRequest request = mutationRequest(slipNo, today.plusDays(1), "PURCHASE", "CASH",
                1000, "Task8 VBA replacement item");
        request.setUpdateIfExists(true);

        VbaSyncResultDTO result = slipService.syncFromVba(request);

        assertThat(result.getStatus()).isEqualTo("ERROR");
        assertThat(result.getMessage()).contains("締め処理後");
        assertThat(mutationSnapshot(slipId)).isEqualTo(before);
    }

    @Test
    void openReopenedAndMissingPeriodsPermitMutationsWithoutCreatingCashPeriods() {
        LocalDate today = NoonClock.TODAY;
        prepareOperationalDay(today, "OPEN");
        int periodsBeforeOpen = periodCount();
        slipService.create(mutationRequest(null, today, "PURCHASE", "CASH", 1000,
                "Task8 open path item"));
        assertThat(periodCount()).isEqualTo(periodsBeforeOpen);

        prepareReopenedOperationalDay(today);
        int periodsBeforeReopened = periodCount();
        slipService.create(mutationRequest(null, today, "PURCHASE", "CASH", 1000,
                "Task8 reopened path item"));
        assertThat(periodCount()).isEqualTo(periodsBeforeReopened);

        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager,
                insertOperator("nop-" + UUID.randomUUID().toString().substring(0, 20), "1234"),
                today.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "order-no-period-" + UUID.randomUUID());
        int periodsBeforeMissing = periodCount();
        slipService.create(mutationRequest(null, today, "PURCHASE", "CASH", 1000,
                "Task8 no period item"));
        assertThat(periodCount()).isEqualTo(periodsBeforeMissing);
    }

    @Test
    void nonPredicateTransitionsRemainAllowedAcrossClosedPeriod() {
        LocalDate today = NoonClock.TODAY;
        prepareBlockedOperationalDay(today);
        long printed = insertMutationSlip(731200, today, "PURCHASE", "PRINTED", "CASH", 1000,
                "Task8 cancel print item");
        slipService.cancelPrint(printed);
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, printed))
                .isEqualTo("SAVED");

        long voided = insertMutationSlip(731201, today, "PURCHASE", "VOID", "CASH", 1000,
                "Task8 permanent delete item");
        slipService.permanentDelete(voided, "Task8 operator");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id=?", Integer.class, voided))
                .isZero();
    }

    /** 🔴 テストの伝票（V123・BOARD #66 部分 2）は仕入の現金引き出しの未払い一覧・件数に入れない（締めを塞がない） */
    @Test
    void testSlipsStayOutOfTheOutstandingListAndCount() {
        LocalDate today = NoonClock.TODAY;
        prepareOperationalDay(today, "OPEN");
        long before = cashClosingRepository.outstandingOrderCount(today);
        long live = insertMutationSlip(731220, today, "PURCHASE", "PRINTED", "CASH", 1000, "BOARD66 live");
        long test = insertMutationSlip(731221, today, "PURCHASE", "PRINTED", "CASH", 1000, "BOARD66 test");
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", test);

        assertThat(cashClosingRepository.outstandingOrders(today))
                .extracting(CashClosingRepository.OutstandingOrderRow::slipId)
                .contains(live).doesNotContain(test);
        assertThat(cashClosingRepository.outstandingOrderCount(today)).isEqualTo(before + 1);
    }

    @Test
    void canonicalOutstandingListAndCountApplyTheSameOperationalHorizon() {
        LocalDate today = NoonClock.TODAY;
        prepareOperationalDay(today, "OPEN");
        List<Long> existingToday = cashClosingRepository.outstandingOrders(today).stream()
                .map(CashClosingRepository.OutstandingOrderRow::slipId)
                .toList();
        long existingTodayCount = cashClosingRepository.outstandingOrderCount(today);
        long visible = insertMutationSlip(731210, today, "PURCHASE", "PRINTED", "CASH", 1000,
                "Task8 canonical visible item");
        LocalDate beforeHorizon = today.minusMonths(1)
                .with(java.time.temporal.TemporalAdjusters.lastDayOfMonth());
        List<Long> existingBeforeHorizon = cashClosingRepository.outstandingOrders(beforeHorizon)
                .stream().map(CashClosingRepository.OutstandingOrderRow::slipId).toList();
        long existingBeforeHorizonCount = cashClosingRepository.outstandingOrderCount(beforeHorizon);
        long excluded = insertMutationSlip(731211, beforeHorizon, "PURCHASE", "PRINTED", "CASH", 1000,
                "Task8 canonical pre-horizon item");

        assertThat(cashClosingRepository.outstandingOrders(today)).extracting(
                        CashClosingRepository.OutstandingOrderRow::slipId)
                .containsAll(existingToday)
                .contains(visible);
        assertThat(cashClosingRepository.outstandingOrderCount(today))
                .isEqualTo(existingTodayCount + 1);
        assertThat(cashClosingRepository.outstandingOrders(beforeHorizon)).extracting(
                        CashClosingRepository.OutstandingOrderRow::slipId)
                .containsExactlyElementsOf(existingBeforeHorizon)
                .doesNotContain(excluded);
        assertThat(cashClosingRepository.outstandingOrderCount(beforeHorizon))
                .isEqualTo(existingBeforeHorizonCount);
    }

    @Test
    void firstOrderCashHandoverLazyCreatesCurrentDrawerPeriodAndReplayCreatesNone()
            throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-lazy-period-operator", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                today.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "order-lazy-" + UUID.randomUUID());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", operatorId);
        long slipId = insertSimpleSlip(validCase(730000, today));
        String key = "order-lazy-period-" + UUID.randomUUID();
        String body = handoverBody(0, 1000, "CASH_DELIVERED", "1234");

        try {
            String first = performHandover(slipId, operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
            assertThat(jdbc.queryForMap("SELECT period_start,period_end,state,"
                            + "opened_from_close_version_id FROM cash_control_periods "
                            + "WHERE account_code='PURCHASE_DRAWER' AND state='OPEN'"))
                    .containsEntry("period_start", java.sql.Date.valueOf(today))
                    .containsEntry("period_end", java.sql.Date.valueOf(today))
                    .containsEntry("state", "OPEN");
            assertThat(jdbc.queryForObject("SELECT opened_from_close_version_id IS NOT NULL "
                    + "FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' AND state='OPEN'",
                    Boolean.class)).isTrue();

            jdbc.update("DELETE FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER' "
                    + "AND state='OPEN'");
            int beforeReplay = jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
            String replay = performHandover(slipId, operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
            assertThat(replay).isEqualTo(first);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                    .isEqualTo(beforeReplay);
        } finally {
            jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        }
    }

    @Test
    void priorDayOutstandingOrderCanBeHandedOverAgainstTheUniqueOldPeriodAndReplaysOnce()
            throws Exception {
        LocalDate today = NoonClock.TODAY;
        LocalDate priorDay = today.minusDays(1);
        long operatorId = insertOperator("order-late-handover-operator", "1234");
        openPurchaseDrawer(priorDay, operatorId);
        long priorSlipId = insertSimpleSlip(validCase(730013, priorDay));
        String key = "order-late-handover-730013";
        String body = handoverBody(0, 1000, "CASH_DELIVERED", "1234");
        OrderFacts beforeGuards = orderFacts();
        performHandover(priorSlipId, operatorId, "order-late-wrong-pin",
                handoverBody(0, 1000, "CASH_DELIVERED", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));

        long otherOperatorId = insertOperator("order-late-other-operator", "1234");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", otherOperatorId);
        performHandover(priorSlipId, operatorId, "order-late-wrong-custodian", body)
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("CASH_CUSTODIAN_REQUIRED"));
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", operatorId);

        UUID pendingId = UUID.randomUUID();
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,reason,idempotency_key) "
                            + "VALUES (?::uuid,'PURCHASE_DRAWER',?,?,?,?)",
                    pendingId.toString(), operatorId, otherOperatorId, "翌日引継ぎ試験",
                    "order-late-pending-" + pendingId);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=?::uuid "
                    + "WHERE account_code='PURCHASE_DRAWER'", pendingId.toString());
        });
        performHandover(priorSlipId, operatorId, "order-late-pending", body)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CUSTODY_HANDOVER_PENDING"));
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,"
                            + "actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?::uuid,'CANCELLED',?,?,?)",
                    pendingId.toString(), operatorId, "翌日引継ぎ取消",
                    "order-late-pending-cancel-" + pendingId);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'");
        });
        assertThat(orderFacts()).isEqualTo(beforeGuards);
        assertNoDerivedFactsForSlip(priorSlipId);


        String first = performHandover(priorSlipId, operatorId, key, body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.businessDate").value(priorDay.toString()))
                .andReturn().getResponse().getContentAsString();
        String replay = performHandover(priorSlipId, operatorId, key, body)
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT business_date FROM cash_events "
                        + "WHERE event_type='CASH_ORDER_PAID_OUT' AND source_type='CASH_ORDER' "
                        + "AND source_id=?", LocalDate.class, Long.toString(priorSlipId)))
                .isEqualTo(priorDay);
        Instant occurredAt = jdbc.queryForObject("SELECT occurred_at FROM cash_events "
                        + "WHERE event_type='CASH_ORDER_PAID_OUT' AND source_type='CASH_ORDER' "
                        + "AND source_id=?",
                (rs, row) -> rs.getObject(1, java.time.OffsetDateTime.class).toInstant(),
                Long.toString(priorSlipId));
        assertThat(occurredAt).isEqualTo(NoonClock.NOW);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                        + "WHERE event_type='CASH_ORDER_PAID_OUT' AND source_type='CASH_ORDER' "
                        + "AND source_id=?", Integer.class, Long.toString(priorSlipId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings posting "
                        + "JOIN cash_events event ON event.id=posting.event_id "
                        + "WHERE event.source_type='CASH_ORDER' AND event.source_id=?",
                Integer.class, Long.toString(priorSlipId))).isOne();

        long todaySlipId = insertSimpleSlip(validCase(730014, today));
        assertBlockedWithoutFacts(todaySlipId, operatorId, "order-new-day-still-blocked",
                409, "CASH_PERIOD_NOT_WRITABLE");
    }

    @Test
    void explicitCurrentCashOrderHandoverCreatesBusinessProjectionAndOnePurchasePayout() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-handover-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long productId = jdbc.queryForObject("INSERT INTO products(name,unit_price,category) "
                + "VALUES ('Task3 order copper',500,'銅') RETURNING id", Long.class);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (730001,?::date + time '09:30','現金客','現金担当',20,10000,909,"
                        + "'PURCHASE','PRINTED','CASH',0) RETURNING id",
                Long.class, today);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,net_weight,unit_price,amount) "
                        + "VALUES (?,1,?,'Task3 order copper',20,500,10000)", slipId, productId);

        String body = """
                {
                  "slipVersion": 0,
                  "confirmationAmount": 10000,
                  "handoverState": "CASH_DELIVERED",
                  "pin": "1234"
                }
                """;

        String first = mvc.perform(post("/cash-control/orders/{slipId}/cash-handover", slipId)
                        .header("Idempotency-Key", "order-handover-730001")
                        .requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "stale-token-name")
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.eventType").value("CASH_ORDER_PAID_OUT"))
                .andExpect(jsonPath("$.accountCode").value("PURCHASE_DRAWER"))
                .andExpect(jsonPath("$.amount").value(10000))
                .andReturn().getResponse().getContentAsString();

        String replay = mvc.perform(post("/cash-control/orders/{slipId}/cash-handover", slipId)
                        .header("Idempotency-Key", "order-handover-730001")
                        .requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "stale-token-name")
                        .requestAttr("role", "OPERATOR")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        String nonCanonicalStateReplay = mvc.perform(
                        post("/cash-control/orders/{slipId}/cash-handover", slipId)
                                .header("Idempotency-Key", "order-handover-730001")
                                .requestAttr("operatorId", operatorId)
                                .requestAttr("operatorName", "stale-token-name")
                                .requestAttr("role", "OPERATOR")
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(body.replace("CASH_DELIVERED", "NOT_DELIVERED")))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        assertThat(replay).isEqualTo(first);
        assertThat(nonCanonicalStateReplay).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE slip_id=? "
                        + "AND transaction_type='INBOUND'", Integer.class, slipId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? "
                        + "AND action='LEDGER_CONFIRM'", Integer.class, slipId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                        + "AND source_id=? AND source_version=1 AND event_type='CASH_ORDER_PAID_OUT'",
                Integer.class, Long.toString(slipId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                        + "WHERE e.source_type='CASH_ORDER' AND e.source_id=? "
                        + "AND p.account_code='PURCHASE_DRAWER' AND p.signed_amount=-10000 "
                        + "AND p.affects_operating_expected", Integer.class, Long.toString(slipId))).isOne();
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, slipId))
                .isEqualTo("LEDGER_CONFIRMED");
    }

    @Test
    void differentIdempotencyKeyForSameOrderReturnsStableAlreadyPaidOutConflict() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-source-conflict-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (730002,?::date + time '10:00','現金客2','現金担当',1,2500,227,"
                        + "'PURCHASE','PRINTED','CASH',0) RETURNING id",
                Long.class, today);

        String body = """
                {
                  "slipVersion": 0,
                  "confirmationAmount": 2500,
                  "handoverState": "CASH_DELIVERED",
                  "pin": "1234"
                }
                """;

        performHandover(slipId, operatorId, "order-source-first", body)
                .andExpect(status().isCreated());

        performHandover(slipId, operatorId, "order-source-second", body)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_ALREADY_PAID_OUT"));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                + "AND source_id=?", Integer.class, Long.toString(slipId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isOne();
    }

    @Test
    void sameKeySourceVersionMismatchIsIdempotencyConflictWithoutBusinessMutation()
            throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-source-version-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long slipId = insertSimpleSlip(validCase(730006, today));
        String rawKey = "order-source-version-mismatch";
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            long eventId = jdbc.queryForObject("INSERT INTO cash_events(event_type,business_date,amount,"
                            + "source_type,source_id,source_version,idempotency_key,actor_operator_id,reason) "
                            + "VALUES ('CASH_ORDER_PAID_OUT',?,1000,'CASH_ORDER',?,2,?,?,?) RETURNING id",
                    Long.class, today, Long.toString(slipId), "business-order:" + sha256(rawKey),
                    operatorId, "注文現金引渡し");
            jdbc.update("INSERT INTO cash_postings(event_id,account_code,account_seq,signed_amount,"
                            + "affects_operating_expected) VALUES (?,'PURCHASE_DRAWER',1,-1000,TRUE)",
                    eventId);
        });
        OrderFacts before = orderFacts();

        performHandover(slipId, operatorId, rawKey,
                handoverBody(0, 1000, "CASH_DELIVERED", "1234"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));

        assertThat(orderFacts()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payables WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?",
                Integer.class, slipId)).isZero();
    }

    @Test
    void concurrentSameKeyOrderHandoverCommitsOneCanonicalBusinessAndCashEffect()
            throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-concurrent-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long slipId = insertSimpleSlip(validCase(730004, today));
        String body = handoverBody(0, 1000, "CASH_DELIVERED", "1234");
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<org.springframework.test.web.servlet.MvcResult> call = () -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) {
                    throw new AssertionError("concurrent handover start timed out");
                }
                return performHandover(slipId, operatorId, "order-concurrent-same-key", body)
                        .andReturn();
            };
            Future<org.springframework.test.web.servlet.MvcResult> first = pool.submit(call);
            Future<org.springframework.test.web.servlet.MvcResult> second = pool.submit(call);
            assertThat(ready.await(10, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            var firstResult = first.get(20, TimeUnit.SECONDS);
            var secondResult = second.get(20, TimeUnit.SECONDS);

            assertThat(firstResult.getResponse().getStatus()).isEqualTo(201);
            assertThat(secondResult.getResponse().getStatus()).isEqualTo(201);
            assertThat(secondResult.getResponse().getContentAsString())
                    .isEqualTo(firstResult.getResponse().getContentAsString());
        } finally {
            pool.shutdownNow();
            assertThat(pool.awaitTermination(10, TimeUnit.SECONDS)).isTrue();
        }

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? "
                + "AND action='LEDGER_CONFIRM'", Integer.class, slipId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                + "AND source_id=?", Integer.class, Long.toString(slipId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e "
                + "ON e.id=p.event_id WHERE e.source_type='CASH_ORDER' AND e.source_id=?",
                Integer.class, Long.toString(slipId))).isOne();
    }

    @Test
    void losingPostBusinessEventClaimRollsBackNewOrderFactsInsteadOfReturningWinner()
            throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-claim-loss-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long slipId = insertSimpleSlip(validCase(730005, today));
        String rawKey = "order-forced-claim-loss";
        String canonicalKey = "business-order:" + sha256(rawKey);
        OrderFacts before = orderFacts();
        installOrderClaimLossTrigger(slipId, operatorId, canonicalKey);
        try {
            performHandover(slipId, operatorId, rawKey,
                    handoverBody(0, 1000, "CASH_DELIVERED", "1234"))
                    .andExpect(status().isConflict())
                    .andExpect(jsonPath("$.code").value("CASH_IDEMPOTENCY_RACE"));
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS task3_force_order_claim_loss "
                    + "ON cash_ledger_entries");
            jdbc.execute("DROP FUNCTION IF EXISTS task3_force_order_claim_loss()");
        }

        assertThat(orderFacts()).isEqualTo(before);
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, slipId))
                .isEqualTo("PRINTED");
        assertThat(jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId))
                .isZero();
        assertNoDerivedFactsForSlip(slipId);
    }

    @Test
    void postingFailureRollsBackLedgerInventoryAuditSlipAndCashEventTogether() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-rollback-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long productId = jdbc.queryForObject("INSERT INTO products(name,unit_price,category) "
                + "VALUES ('Task3 rollback copper',500,'銅') RETURNING id", Long.class);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (730003,?::date + time '10:30','全取消確認客','現金担当',4,2000,182,"
                        + "'PURCHASE','PRINTED','CASH',0) RETURNING id",
                Long.class, today);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,net_weight,unit_price,amount) "
                + "VALUES (?,1,?,'Task3 rollback copper',4,500,2000)", slipId, productId);

        jdbc.execute("CREATE OR REPLACE FUNCTION task3_fail_purchase_posting() RETURNS trigger "
                + "LANGUAGE plpgsql AS 'BEGIN IF NEW.account_code = ''PURCHASE_DRAWER'' THEN "
                + "RAISE EXCEPTION ''task3 forced posting failure''; END IF; RETURN NEW; END'");
        jdbc.execute("CREATE TRIGGER task3_fail_purchase_posting BEFORE INSERT ON cash_postings "
                + "FOR EACH ROW EXECUTE FUNCTION task3_fail_purchase_posting()");
        try {
            performHandover(slipId, operatorId, "order-rollback-posting", """
                    {
                      "slipVersion": 0,
                      "confirmationAmount": 2000,
                      "handoverState": "CASH_DELIVERED",
                      "pin": "1234"
                    }
                    """).andExpect(status().is5xxServerError());
        } finally {
            jdbc.execute("DROP TRIGGER IF EXISTS task3_fail_purchase_posting ON cash_postings");
            jdbc.execute("DROP FUNCTION IF EXISTS task3_fail_purchase_posting()");
        }

        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, slipId))
                .isEqualTo("PRINTED");
        assertThat(jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payables WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                + "AND source_id=?", Integer.class, Long.toString(slipId))).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                + "WHERE e.source_type='CASH_ORDER' AND e.source_id=?",
                Integer.class, Long.toString(slipId))).isZero();
    }

    @Test
    void ineligibleOrderFactsNeverCreateLedgerInventoryAuditPayableOrCashFacts() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-eligibility-operator", "1234");
        openPurchaseDrawer(today, operatorId);

        List<InvalidOrderCase> cases = List.of(
                new InvalidOrderCase(730101, today.minusDays(1), "PURCHASE", "PRINTED", "CASH",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 422, "CASH_ORDER_NOT_TODAY"),
                new InvalidOrderCase(730102, today, "SALE", "PRINTED", "CASH",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 422, "CASH_ORDER_TYPE_INVALID"),
                new InvalidOrderCase(730103, today, "PURCHASE", "VOID", "CASH",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 409, "CASH_ORDER_VOID"),
                // 未印刷（保存しただけ）の注文を現金交付＝出納帳の初回記入にさせない（P1-2・14470ae1 の最小移植）
                new InvalidOrderCase(730111, today, "PURCHASE", "SAVED", "CASH",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 409, "CASH_ORDER_NOT_PRINTED"),
                new InvalidOrderCase(730104, today, "PURCHASE", "PRINTED", "TRANSFER",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 422, "CASH_ORDER_PAYMENT_METHOD_INVALID"),
                new InvalidOrderCase(730105, today, "PURCHASE", "PRINTED", "MONTHLY",
                        0, 1000, 0, 1000, "CASH_DELIVERED", 422, "CASH_ORDER_PAYMENT_METHOD_INVALID"),
                new InvalidOrderCase(730107, today, "PURCHASE", "PRINTED", "CASH",
                        0, 1000, 0, 999, "CASH_DELIVERED", 409, "CASH_CONFIRMATION_AMOUNT_MISMATCH"),
                new InvalidOrderCase(730108, today, "PURCHASE", "PRINTED", "CASH",
                        1, 1000, 0, 1000, "CASH_DELIVERED", 409, "CASH_ORDER_VERSION_CONFLICT"),
                new InvalidOrderCase(730109, today, "PURCHASE", "PRINTED", "CASH",
                        0, 1000, 0, 1000, "CONFIRMED", 422, "CASH_HANDOVER_STATE_INVALID"));

        for (InvalidOrderCase invalid : cases) {
            long slipId = insertSimpleSlip(invalid);
            OrderFacts before = orderFacts();
            performHandover(slipId, operatorId, "order-invalid-" + invalid.slipNo(),
                    handoverBody(invalid.bodyVersion(), invalid.confirmationAmount(),
                            invalid.handoverState(), "1234"))
                    .andExpect(status().is(invalid.httpStatus()))
                    .andExpect(jsonPath("$.code").value(invalid.errorCode()));
            assertThat(orderFacts()).isEqualTo(before);
            assertNoDerivedFactsForSlip(slipId);
        }
    }

    @Test
    void nullOrderCommandFactsReturnStableErrorsWithoutAnyDerivedWrite() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long operatorId = insertOperator("order-null-boundary-operator", "1234");
        openPurchaseDrawer(today, operatorId);
        long slipId = insertSimpleSlip(validCase(730106, today));
        List<NullCommandCase> cases = List.of(
                new NullCommandCase("null", "CASH_BODY_REQUIRED"),
                new NullCommandCase("{\"slipVersion\":0,\"confirmationAmount\":1000,"
                        + "\"handoverState\":null,\"pin\":\"1234\"}",
                        "CASH_HANDOVER_STATE_INVALID"),
                new NullCommandCase("{\"slipVersion\":0,\"confirmationAmount\":null,"
                        + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}",
                        "CASH_AMOUNT_INVALID"),
                new NullCommandCase("{\"slipVersion\":0,\"confirmationAmount\":1000,"
                        + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":null}",
                        "CASH_PIN_REQUIRED"),
                new NullCommandCase("{\"slipVersion\":null,\"confirmationAmount\":1000,"
                        + "\"handoverState\":\"CASH_DELIVERED\",\"pin\":\"1234\"}",
                        "CASH_ORDER_VERSION_REQUIRED"));

        int index = 0;
        for (NullCommandCase invalid : cases) {
            OrderFacts before = orderFacts();
            performHandover(slipId, operatorId, "order-null-" + index++, invalid.body())
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value(invalid.errorCode()));
            assertThat(orderFacts()).isEqualTo(before);
            assertNoDerivedFactsForSlip(slipId);
        }
    }

    @Test
    void wrongAndLockedActionPinNeverCreateOrderOrCashFacts() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long wrongPinActor = insertOperator("order-wrong-pin-operator", "1234");
        openPurchaseDrawer(today, wrongPinActor);
        long slipId = insertSimpleSlip(new InvalidOrderCase(730110, today, "PURCHASE", "PRINTED",
                "CASH", 0, 1000, 0, 1000, "CASH_DELIVERED", 0, ""));
        OrderFacts before = orderFacts();

        performHandover(slipId, wrongPinActor, "order-wrong-pin-invalid-semantics",
                handoverBody(99, 999, "NOT_DELIVERED", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        performHandover(slipId, wrongPinActor, "order-wrong-pin",
                handoverBody(0, 1000, "CASH_DELIVERED", "9999"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        assertThat(orderFacts()).isEqualTo(before);

        long lockedActor = insertOperator("order-locked-pin-operator", "2468");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", lockedActor);
        for (int attempt = 0; attempt < 5; attempt++) {
            performHandover(slipId, lockedActor, "order-pin-lock-" + attempt,
                    handoverBody(0, 1000, "CASH_DELIVERED", "0000"))
                    .andExpect(status().isUnauthorized())
                    .andExpect(jsonPath("$.code").value("CASH_PIN_INVALID"));
        }
        performHandover(slipId, lockedActor, "order-pin-locked",
                handoverBody(0, 1000, "CASH_DELIVERED", "2468"))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.code").value("CASH_PIN_LOCKED"));
        assertThat(orderFacts()).isEqualTo(before);
        assertNoDerivedFactsForSlip(slipId);
    }

    @Test
    void custodianPendingHandoverCountingAndPreCutoverMissingPeriodBlockNewOrderCashWrites() throws Exception {
        LocalDate today = NoonClock.TODAY;
        long actorId = insertOperator("order-state-operator", "1234");
        long otherId = insertOperator("order-state-other", "1234");
        openPurchaseDrawer(today, actorId);
        int slipNo = 730120;

        long notCustodianSlip = insertSimpleSlip(validCase(slipNo++, today));
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", otherId);
        assertBlockedWithoutFacts(notCustodianSlip, actorId, "order-not-custodian", 403,
                "CASH_CUSTODIAN_REQUIRED");

        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", actorId);
        UUID handoverId = UUID.randomUUID();
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_custody_handovers(id,account_code,outgoing_operator_id,"
                            + "proposed_incoming_operator_id,reason,idempotency_key) "
                            + "VALUES (?::uuid,'PURCHASE_DRAWER',?,?,?,?)",
                    handoverId.toString(), actorId, otherId, "試験引継ぎ", "order-pending-" + handoverId);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=?::uuid "
                    + "WHERE account_code='PURCHASE_DRAWER'", handoverId.toString());
        });
        long pendingSlip = insertSimpleSlip(validCase(slipNo++, today));
        assertBlockedWithoutFacts(pendingSlip, actorId, "order-pending", 409,
                "CUSTODY_HANDOVER_PENDING");
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.update("INSERT INTO cash_custody_handover_actions(handover_id,action_type,"
                            + "actor_operator_id,reason,idempotency_key) VALUES (?::uuid,'CANCELLED',?,?,?)",
                    handoverId.toString(), actorId, "試験取消", "order-pending-cancel-" + handoverId);
            jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL "
                    + "WHERE account_code='PURCHASE_DRAWER'");
        });

        jdbc.update("UPDATE cash_control_periods SET state='COUNTING' "
                + "WHERE account_code='PURCHASE_DRAWER'");
        long countingSlip = insertSimpleSlip(validCase(slipNo++, today));
        assertBlockedWithoutFacts(countingSlip, actorId, "order-counting", 409,
                "CASH_PERIOD_NOT_WRITABLE");

        jdbc.update("DELETE FROM cash_control_periods WHERE account_code='PURCHASE_DRAWER'");
        long noPeriodSlip = insertSimpleSlip(validCase(slipNo, today));
        assertBlockedWithoutFacts(noPeriodSlip, actorId, "order-no-period", 409,
                "CASH_CUTOVER_NOT_READY");
        openPurchaseDrawer(today, actorId);
    }

    @Test
    void legacySaveEditPrintVoidDeleteAndLedgerConfirmCancelNeverMovePhysicalCash() throws Exception {
        CashFactCounts before = cashFactCounts();
        String createBody = webSlipBody(null, "初回保存");
        String created = mvc.perform(post("/slips")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(createBody))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        JsonNode createdJson = objectMapper.readTree(created);
        long webSlipId = createdJson.path("id").asLong();
        int version = createdJson.path("version").asInt();

        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .put("/slips/{id}", webSlipId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(webSlipBody(version, "編集保存")))
                .andExpect(status().isOk());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .get("/slips/{id}/print", webSlipId))
                .andExpect(status().isOk());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/slips/{id}/mark-printed", webSlipId)
                        .param("paymentType", "CASH"))
                .andExpect(status().isOk());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .delete("/slips/{id}", webSlipId)
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"Task3 legacy void\",\"operator\":\"現金担当\"}"))
                .andExpect(status().isNoContent());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .delete("/slips/{id}/permanent", webSlipId)
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"operator\":\"現金担当\"}"))
                // 印刷した伝票は作廃までで物理削除しない（大王 11-05 問答卡）
                .andExpect(status().isConflict());

        LocalDate today = NoonClock.TODAY;
        long ledgerSlipId = insertSimpleSlip(validCase(730220, today));
        mvc.perform(post("/cash/ledger/confirm")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"slipId\":" + ledgerSlipId + "}"))
                .andExpect(status().isCreated());
        long ledgerId = jdbc.queryForObject(
                "SELECT id FROM cash_ledger_entries WHERE slip_id=?", Long.class, ledgerSlipId);
        long cancelOperatorId = insertOperator("ledger-cancel-operator", "1234");
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .delete("/cash/ledger/{id}", ledgerId)
                        .requestAttr("role", "OPERATOR")
                        .requestAttr("operatorId", cancelOperatorId)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"reason\":\"誤記入のため\"}"))
                .andExpect(status().isOk());

        assertThat(cashFactCounts()).isEqualTo(before);
    }

    private void prepareBlockedOperationalDay(LocalDate day) {
        prepareOperationalDay(day, "COUNTING");
    }

    private void prepareOperationalDay(LocalDate day, String state) {
        // This class shares one PostgreSQL container. A preceding test may have left an OPEN
        // period for the same JST business date, making the guard result depend on method order.
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        long operatorId = insertOperator("mut-" + UUID.randomUUID().toString().substring(0, 20), "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                day.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "order-mutation-" + UUID.randomUUID());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", operatorId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY',?)",
                day, day, state);
    }

    private void prepareReopenedOperationalDay(LocalDate day) {
        long operatorId = insertOperator("reo-" + UUID.randomUUID().toString().substring(0, 20), "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                day.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "order-reopened-" + UUID.randomUUID());
        new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
            jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                    + "WHERE account_code='PURCHASE_DRAWER'", operatorId);
            long source = jdbc.queryForObject("SELECT active_close_version_id FROM cash_control_periods "
                    + "WHERE account_code='PURCHASE_DRAWER'", Long.class);
            long periodId = jdbc.queryForObject("INSERT INTO cash_control_periods(account_code,"
                            + "period_start,period_end,cadence,state,opened_from_close_version_id) "
                            + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY','OPEN',?) RETURNING id",
                    Long.class, day, day, source);
            UUID sessionId = UUID.randomUUID();
            jdbc.update("INSERT INTO cash_count_sessions(id,period_id,frozen_event_seq,"
                            + "frozen_expected_total,period_version_at_open,opened_by_operator_id,"
                            + "idempotency_key) VALUES (?,?,0,1000,0,?,?)",
                    sessionId, periodId, operatorId, "reopened-session-" + UUID.randomUUID());
            long attemptId = jdbc.queryForObject("INSERT INTO cash_count_attempts(session_id,attempt_no,"
                            + "counted_total,counted_by_operator_id,idempotency_key) VALUES (?,1,1000,?,?) "
                            + "RETURNING id", Long.class, sessionId, operatorId,
                    "reopened-attempt-" + UUID.randomUUID());
            for (int denomination : new int[]{10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1}) {
                jdbc.update("INSERT INTO cash_count_denomination_lines(attempt_id,denomination_value,quantity) "
                                + "VALUES (?,?,?)", attemptId, denomination,
                        denomination == 1_000 ? 1 : 0);
            }
            jdbc.update("INSERT INTO cash_count_session_actions(session_id,action_type,"
                            + "selected_attempt_id,actor_operator_id,reason,idempotency_key) "
                            + "VALUES (?,'COMPLETED',?,?,'Task8 completed',?)", sessionId, attemptId,
                    operatorId, "reopened-complete-" + UUID.randomUUID());
            long closeId = jdbc.queryForObject("SELECT nextval('cash_close_versions_id_seq')", Long.class);
            jdbc.update("INSERT INTO cash_close_versions(id,period_id,revision,count_session_id,"
                            + "selected_attempt_id,state,opening_total,frozen_event_seq,final_event_seq,"
                            + "frozen_expected_total,initial_actual_total,original_variance,settlement_total,"
                            + "final_actual_total,final_difference,next_opening_total,counted_by_operator_id,"
                            + "closed_by_operator_id,idempotency_key) VALUES (?,?,1,?,?,'CLOSED_OK',"
                            + "1000,0,0,1000,1000,0,0,1000,0,1000,?,?,?)",
                    closeId, periodId, sessionId, attemptId, operatorId, operatorId,
                    "reopened-close-" + UUID.randomUUID());
            jdbc.update("UPDATE cash_control_periods SET state='CLOSED_OK',version=1,"
                    + "active_close_version_id=? WHERE id=?", closeId, periodId);
            jdbc.update("INSERT INTO cash_action_approvals(action_type,aggregate_type,aggregate_id,"
                            + "decision,actor_operator_id,approver_operator_id,reason,idempotency_key) "
                            + "VALUES ('REOPEN','CASH_CLOSE_VERSION',?,'APPROVED',?,?,?,?)",
                    Long.toString(closeId), operatorId, operatorId, "Task8 reopen",
                    "reopened-approval-" + UUID.randomUUID());
            jdbc.update("UPDATE cash_control_periods SET state='REOPENED',version=2 WHERE id=?", periodId);
        });
    }

    private Long prepareMutationSubject(OutstandingMutationPath path, int slipNo, LocalDate day) {
        return switch (path) {
            case WEB_CREATE, VBA_CREATE -> null;
            case UPDATE_TYPE, CORRECT_TYPE, BATCH_CORRECT_TYPE ->
                    insertMutationSlip(slipNo, day, "SALE", "SAVED", "CASH", 1000,
                            "Task8 type item " + slipNo);
            case UPDATE_PAYMENT, EXECUTE_ACTIONS_PRINT, MARK_PRINTED ->
                    insertMutationSlip(slipNo, day, "PURCHASE", "SAVED", "TRANSFER", 1000,
                            "Task8 payment item " + slipNo);
            case EXECUTE_ACTIONS_PRINT_LEDGERED, MARK_PRINTED_LEDGERED ->
                    insertMutationSlip(slipNo, day, "PURCHASE", "LEDGER_CONFIRMED", "TRANSFER", 1000,
                            "Task8 ledgered payment item " + slipNo);
            case UPDATE_AMOUNT -> insertMutationSlip(slipNo, day, "PURCHASE", "SAVED", "CASH", 0,
                    "Task8 zero item " + slipNo);
            case RESTORE -> {
                long id = insertMutationSlip(slipNo, day, "PURCHASE", "VOID", "CASH", 1000,
                        "Task8 restore item " + slipNo);
                jdbc.update("UPDATE slips SET previous_status='PRINTED' WHERE id=?", id);
                yield id;
            }
            case VOID, BATCH_VOID -> insertMutationSlip(slipNo, day, "PURCHASE", "PRINTED", "CASH",
                    1000, "Task8 void item " + slipNo);
            case RECLASSIFY -> {
                long id = insertMutationSlip(slipNo, day, "PURCHASE", "PRINTED", "CASH", 1000,
                        "Task8 reclassify item " + slipNo);
                Map<String, Object> confirmed = slipService.confirmLedgerEntry(slipNo);
                assertThat(confirmed.get("status")).isEqualTo("CREATED");
                yield id;
            }
        };
    }

    private void invokeMutation(OutstandingMutationPath path, Long slipId, int slipNo, LocalDate day) {
        switch (path) {
            case WEB_CREATE -> slipService.create(mutationRequest(null, day, "PURCHASE", "CASH", 1000,
                    "Task8 web new product " + slipNo));
            case VBA_CREATE -> slipService.createFromVba(mutationRequest(slipNo, day, "PURCHASE", "CASH",
                    1000, "Task8 VBA new product " + slipNo));
            case UPDATE_TYPE -> slipService.update(slipId,
                    mutationRequest(null, day, "PURCHASE", "CASH", 1000,
                            "Task8 update type product " + slipNo));
            case UPDATE_PAYMENT -> slipService.update(slipId,
                    mutationRequest(null, day, "PURCHASE", "CASH", 1000,
                            "Task8 update payment product " + slipNo));
            case UPDATE_AMOUNT -> slipService.update(slipId,
                    mutationRequest(null, day, "PURCHASE", "CASH", 1000,
                            "Task8 update amount product " + slipNo));
            case CORRECT_TYPE -> slipService.correctSlipType(slipId, "PURCHASE", null, "Task8 operator");
            case BATCH_CORRECT_TYPE ->
                    slipService.correctSlipTypeBatch(List.of(slipId), "PURCHASE", "Task8 operator");
            case EXECUTE_ACTIONS_PRINT, EXECUTE_ACTIONS_PRINT_LEDGERED -> slipService.executeActions(slipId,
                    Map.of("print", true, "paymentType", "CASH"));
            case MARK_PRINTED, MARK_PRINTED_LEDGERED -> slipService.markAsPrinted(slipId, "CASH");
            case RESTORE -> slipService.restore(slipId);
            case VOID -> slipService.delete(slipId, "Task8 close guard", "Task8 operator");
            case BATCH_VOID ->
                    slipService.batchVoid(List.of(slipId), "Task8 close guard", "Task8 operator");
            case RECLASSIFY -> {
                Integer version = jdbc.queryForObject("SELECT version FROM slips WHERE id=?", Integer.class, slipId);
                slipService.reclassifyLedgeredSlipAsSale(slipId, version, "Task8 operator");
            }
        }
    }

    private CreateSlipRequest mutationRequest(Integer slipNo, LocalDate day, String type,
                                              String method, long amount, String productName) {
        CreateSlipRequest.CreateSlipItemRequest item = CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName(productName)
                .grossWeight(BigDecimal.ONE)
                .emptyWeight(BigDecimal.ZERO)
                .dustRate(BigDecimal.ZERO)
                .weightDeduction(BigDecimal.ZERO)
                .unitPrice(BigDecimal.valueOf(amount))
                .build();
        return CreateSlipRequest.builder()
                .slipNo(slipNo)
                .transactionDate(day.toString())
                .customerName("Task8 mutation customer " + (slipNo != null ? slipNo : productName))
                .operatorName("Task8 operator")
                .slipType(type)
                .paymentMethod(method)
                .skipNotification(true)
                .items(List.of(item))
                .build();
    }

    private long insertMutationSlip(int slipNo, LocalDate day, String type, String status,
                                    String method, long amount, String productName) {
        long productId = jdbc.queryForObject("INSERT INTO products(name,unit_price,category) "
                + "VALUES (?,?,'Task8') RETURNING id", Long.class, productName, amount);
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,"
                        + "payment_method,version) VALUES (?,?::date + time '11:00',"
                        + "'Task8 mutation customer','Task8 operator',1,?,0,?,?,?,0) RETURNING id",
                Long.class, slipNo, day, amount, type, status, method);
        jdbc.update("INSERT INTO slip_items(slip_id,line_no,product_id,product_name,net_weight,"
                        + "unit_price,amount) VALUES (?,1,?,?,1,?,?)",
                slipId, productId, productName, amount, amount);
        return slipId;
    }

    private MutationSnapshot mutationSnapshot(Long slipId) {
        String slip = slipId == null ? null : jdbc.queryForObject(
                "SELECT to_jsonb(s)::text FROM slips s WHERE id=?", String.class, slipId);
        String items = slipId == null ? "[]" : jdbc.queryForObject("SELECT COALESCE(jsonb_agg(to_jsonb(i) "
                        + "ORDER BY i.id),'[]'::jsonb)::text FROM slip_items i WHERE slip_id=?",
                String.class, slipId);
        return new MutationSnapshot(slip, items,
                jdbc.queryForObject("SELECT count(*) FROM slips", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM slip_items", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM products", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM customers", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class));
    }

    private int periodCount() {
        return jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
    }

    private org.springframework.test.web.servlet.ResultActions performHandover(
            long slipId, long operatorId, String key, String body) throws Exception {
        return mvc.perform(post("/cash-control/orders/{slipId}/cash-handover", slipId)
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId)
                .requestAttr("operatorName", "stale-token-name")
                .requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private long insertOperator(String loginCode, String pin) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('現金担当',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, loginCode, new BCryptPasswordEncoder().encode(pin));
    }

    private void openPurchaseDrawer(LocalDate businessDate, long custodianId) {
        // Keep this shared-container class isolated even when a suite crosses JST midnight.
        jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PURCHASE_DRAWER'", custodianId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',?,?, 'DAILY','OPEN')",
                businessDate, businessDate);
    }

    private void installOrderClaimLossTrigger(long slipId, long actorId, String canonicalKey) {
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION task3_force_order_claim_loss()
                RETURNS trigger LANGUAGE plpgsql AS $function$
                DECLARE forced_event_id bigint;
                DECLARE forced_account_seq bigint;
                BEGIN
                  INSERT INTO cash_events(event_type,business_date,amount,source_type,source_id,
                                          source_version,idempotency_key,actor_operator_id,reason)
                  VALUES ('CASH_ORDER_PAID_OUT',current_date,NEW.amount,'CASH_ORDER',
                          '%d',1,'%s',%d,'Task3 forced idempotency winner')
                  RETURNING id INTO forced_event_id;
                  SELECT COALESCE(max(account_seq),0)+1 INTO forced_account_seq
                    FROM cash_postings WHERE account_code='PURCHASE_DRAWER';
                  INSERT INTO cash_postings(event_id,account_code,account_seq,signed_amount,
                                            affects_operating_expected)
                  VALUES (forced_event_id,'PURCHASE_DRAWER',forced_account_seq,-NEW.amount,TRUE);
                  RETURN NEW;
                END;
                $function$;
                """.formatted(slipId, canonicalKey, actorId));
        jdbc.execute("CREATE TRIGGER task3_force_order_claim_loss "
                + "AFTER INSERT ON cash_ledger_entries FOR EACH ROW "
                + "WHEN (NEW.slip_id = " + slipId + ") "
                + "EXECUTE FUNCTION task3_force_order_claim_loss()");
    }

    private long insertSimpleSlip(InvalidOrderCase value) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,"
                        + "payment_method,version) VALUES (?,?::date + time '11:00','現金境界客',"
                        + "'現金担当',1,?,0,?,?,?,?) RETURNING id",
                Long.class, value.slipNo(), value.date(), value.totalAmount(), value.slipType(),
                value.status(), value.paymentMethod(), value.persistedVersion());
    }

    private InvalidOrderCase validCase(int slipNo, LocalDate today) {
        return new InvalidOrderCase(slipNo, today, "PURCHASE", "PRINTED", "CASH",
                0, 1000, 0, 1000, "CASH_DELIVERED", 0, "");
    }

    private String handoverBody(int version, long amount, String state, String pin) {
        return "{\"slipVersion\":" + version + ",\"confirmationAmount\":" + amount
                + ",\"handoverState\":\"" + state + "\",\"pin\":\"" + pin + "\"}";
    }

    private String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException exception) {
            throw new AssertionError(exception);
        }
    }

    private void assertBlockedWithoutFacts(long slipId, long operatorId, String key,
                                           int expectedStatus, String expectedCode) throws Exception {
        OrderFacts before = orderFacts();
        performHandover(slipId, operatorId, key,
                handoverBody(0, 1000, "CASH_DELIVERED", "1234"))
                .andExpect(status().is(expectedStatus))
                .andExpect(jsonPath("$.code").value(expectedCode));
        assertThat(orderFacts()).isEqualTo(before);
        assertNoDerivedFactsForSlip(slipId);
    }

    private void assertNoDerivedFactsForSlip(long slipId) {
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM purchase_payables WHERE slip_id=?",
                Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? "
                + "AND action='LEDGER_CONFIRM'", Integer.class, slipId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events WHERE source_type='CASH_ORDER' "
                + "AND source_id=?", Integer.class, Long.toString(slipId))).isZero();
    }

    private OrderFacts orderFacts() {
        return new OrderFacts(
                jdbc.queryForObject("SELECT count(*) FROM cash_ledger_entries", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM inventory_transactions", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM purchase_payables", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE action='LEDGER_CONFIRM'",
                        Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class));
    }

    private CashFactCounts cashFactCounts() {
        return new CashFactCounts(
                jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class),
                jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class));
    }

    private String webSlipBody(Integer version, String remarks) {
        String versionField = version == null ? "" : ",\"version\":" + version;
        return "{\"customerName\":\"Task3旧操作客\",\"operatorName\":\"現金担当\","
                + "\"remarks\":\"" + remarks + "\",\"slipType\":\"PURCHASE\","
                + "\"paymentMethod\":\"CASH\",\"skipNotification\":true" + versionField
                + ",\"items\":[{\"productName\":\"Task3旧操作品\",\"grossWeight\":2,"
                + "\"emptyWeight\":0,\"dustRate\":0,\"weightDeduction\":0,"
                + "\"unitPrice\":500}]}";
    }

    private record InvalidOrderCase(int slipNo, LocalDate date, String slipType, String status,
                                    String paymentMethod, int persistedVersion, long totalAmount,
                                    int bodyVersion, long confirmationAmount, String handoverState,
                                    int httpStatus, String errorCode) { }

    private record OrderFacts(int ledger, int inventory, int payable, int ledgerAudit,
                              int events, int postings) { }

    private record CashFactCounts(int events, int postings) { }

    private record NullCommandCase(String body, String errorCode) { }

    private record MutationSnapshot(String slip, String items, int slips, int slipItems,
                                    int products, int customers, int ledger, int audit) { }

    private enum OutstandingMutationPath {
        WEB_CREATE,
        VBA_CREATE,
        UPDATE_TYPE,
        UPDATE_PAYMENT,
        UPDATE_AMOUNT,
        CORRECT_TYPE,
        BATCH_CORRECT_TYPE,
        EXECUTE_ACTIONS_PRINT,
        EXECUTE_ACTIONS_PRINT_LEDGERED,
        MARK_PRINTED,
        MARK_PRINTED_LEDGERED,
        RESTORE,
        VOID,
        BATCH_VOID,
        RECLASSIFY
    }
}
