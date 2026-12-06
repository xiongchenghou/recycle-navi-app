package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.service.AuthService;
import com.scrapmetalrecycling.service.AuthTokenEpochService;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.support.BeanDefinitionRegistry;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.context.ApplicationContextInitializer;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.dao.DataAccessException;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.ScheduledAnnotationBeanPostProcessor;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.ContextConfiguration;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;

/**
 * Real application transactions, PostgreSQL 15/Flyway, signed JWT and BCrypt.
 * All committed/concurrent fixtures belong solely to this disposable database.
 * The initializer removes scheduling before singleton initialization and does
 * not alter authentication, so it is also safe for legacy cash test suites.
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=true",
        "app.auth.jwt-secret=two-wallet-test-only-signing-key-0123456789abcdef",
        "app.auth.vba-api-key=", "app.auth.scanner-agent-key=",
        "app.public-price.excel-grant.require-pepper=true",
        "app.public-price.excel-grant.pepper=two-wallet-test-only-pepper-0123456789abcdef",
        "app.notification.email.enabled=false", "app.notification.line.enabled=false",
        "app.notification.slack.enabled=false", "app.notification.email.to=",
        "app.notification.line.bot-token=", "app.notification.line.group-id=",
        "app.notification.slack.webhook-url=", "app.backup.enabled=false", "app.backup.s3-bucket=",
        "app.sync-health.scheduled.enabled=false", "app.sync-health.alert-poll.enabled=false",
        "app.sync-health.vba-enabled=false", "app.vba-heartbeat.enabled=false",
        "app.receivable-reminder.enabled=false", "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false", "app.id-document.ocr.sweep.enabled=false",
        "app.id-document.ocr.api-key=", "app.public-price.scheduler.enabled=false",
        "app.public-price.publisher.enabled=false", "app.public-price.publisher.base-url=",
        "app.public-price.publisher.key-id=", "app.public-price.publisher.secret=",
        "app.product-feed.scheduler.enabled=false", "app.price-center.product-public-control.enabled=false",
        "app.excel-emergency.scheduler.enabled=false", "app.excel-emergency.reminder-scheduler.enabled=false",
        "app.nta.app-id=", "metals.api.key=", "spring.mail.host=127.0.0.1", "spring.mail.port=1",
        "spring.mail.username=", "spring.mail.password=", "management.health.mail.enabled=false"
})
@AutoConfigureMockMvc
@ContextConfiguration(initializers = CashTwoWalletBusinessPostgresIntegrationTest.SchedulerOnlyInitializer.class)
@Import(FixedBusinessDayClock.class)
public class CashTwoWalletBusinessPostgresIntegrationTest {
    private static final String SCHEDULER = "org.springframework.context.annotation.internalScheduledAnnotationProcessor";
    private static final AtomicLong SEQUENCE = new AtomicLong();
    private static final String PIN = "6739";
    private static final String PIN_HASH = new BCryptPasswordEncoder().encode(PIN);
    private static final String EXPENSE = "/cash/expenses";
    private static final String PAYABLE = "/payables/payments";
    private static final String CONTEXT = "/cash-control/business-context";
    private static final List<String> TWO_WALLET_ACTIONS = List.of("RECORD_PETTY_EXPENSE", "RECORD_PAYABLE_CASH",
            "CORRECT_PETTY_EXPENSE", "DELETE_PETTY_EXPENSE");

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_two_wallet_business").withUsername("test").withPassword("test");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry properties) {
        properties.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        properties.add("spring.datasource.username", POSTGRES::getUsername);
        properties.add("spring.datasource.password", POSTGRES::getPassword);
        properties.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    @Autowired AuthService auth;
    @Autowired AuthTokenEpochService epoch;
    @Autowired PlatformTransactionManager transactionManager;
    @Autowired ConfigurableApplicationContext application;

    private LocalDate today;
    private Actor admin;
    private Actor operator;
    private long customer;
    private long account;
    private long secondAccount;
    private long category;

    @BeforeEach
    void disposableFixture() {
        assertThat(application.getBeanNamesForType(ScheduledAnnotationBeanPostProcessor.class)).isEmpty();
        assertThat(application.getEnvironment().getProperty("app.auth.enabled", Boolean.class)).isTrue();
        // TRUNCATE belongs only to this class's disposable container, not an app DB.
        jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL");
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,cash_action_approvals,"
                + "cash_business_command_receipts,cash_expenses,cash_deposits,daily_cash_counts,cash_audit_log,"
                + "slips,purchase_payables,purchase_payments,purchase_payment_allocations,"
                + "customer_prepaid_balances RESTART IDENTITY CASCADE");
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0,version=0,"
                + "current_custodian_operator_id=NULL,pending_custody_handover_id=NULL");
        today = FixedBusinessDayClock.TODAY;
        admin = actor("ADMIN");
        operator = actor("OPERATOR");
        customer = customer("現金試験・支払先");
        account = account("初回科目");
        secondAccount = account("訂正科目");
        category = jdbc.queryForObject("INSERT INTO expense_categories(name) VALUES (?) RETURNING id",
                Long.class, "試験カテゴリ" + SEQUENCE.incrementAndGet());
    }

    @AfterEach
    void removeFailureInjection() {
        jdbc.execute("DROP TRIGGER IF EXISTS two_wallet_fail_receipt ON cash_business_command_receipts");
        jdbc.execute("DROP FUNCTION IF EXISTS two_wallet_fail_receipt()");
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "OPERATOR"})
    void bothRolesCreateCorrectAssignAndDeleteWithDatabaseActorAudit(String role) throws Exception {
        Actor actor = actorFor(role);
        JsonNode context = read(actor, CONTEXT);
        assertThat(context.path("mode").asText()).isEqualTo("TWO_WALLET");
        assertThat(context.path("serverBusinessDate").asText()).isEqualTo(today.toString());
        assertThat(context.path("pinRequired").asBoolean()).isTrue();
        assertThat(strings(context.path("allowedActions"))).containsExactlyInAnyOrderElementsOf(TWO_WALLET_ACTIONS);
        String before = cashControlState();
        ObjectNode body = expense(800);
        JsonNode created = create(actor, EXPENSE, "role-expense", body);
        long id = created.path("id").asLong();
        assertThat(created.path("cashCommandDisposition").asText()).isEqualTo("CREATED");
        assertThat(created.path("operatorName").asText()).isEqualTo(actor.name());
        assertThat(created.path("classifiedBy").asText()).isEqualTo(actor.name());
        assertThat(created.path("cashFactImmutable").asBoolean()).isFalse();
        number(created, "accountId", account);
        assertReceipt("CASH_EXPENSE", id, actor, created);

        ObjectNode correction = body.deepCopy();
        correction.remove("pin");
        correction.put("date", today.minusDays(1).toString()).put("amount", 900)
                .put("accountId", secondAccount).put("description", "訂正後")
                .put("operator", "forged-body-operator").put("operatorName", "forged-body-operator");
        JsonNode updated = response(signed(put(EXPENSE + "/" + id), actor).content(correction.toString()), 200);
        number(updated, "amount", 900);
        number(updated, "accountId", secondAccount);
        assertThat(updated.path("expenseDate").asText()).isEqualTo(today.minusDays(1).toString());
        assertThat(jdbc.queryForObject("SELECT operator_name FROM cash_audit_log WHERE entity_type='EXPENSE' "
                + "AND entity_id=? AND action='UPDATE' ORDER BY id DESC LIMIT 1", String.class, id)).isEqualTo(actor.name());

        JsonNode assigned = response(signed(patch(EXPENSE + "/" + id + "/account"), actor)
                .content(json.createObjectNode().put("accountId", account).toString()), 200);
        number(assigned, "accountId", account);
        assertThat(assigned.path("classifiedBy").asText()).isEqualTo(actor.name());
        assertThat(assigned.path("description").asText()).isEqualTo("訂正後");
        response(signed(delete(EXPENSE + "/" + id), actor).param("operator", "forged-query-operator"), 204);
        assertThat(count("cash_expenses")).isZero();
        assertThat(jdbc.queryForObject("SELECT operator_name FROM cash_audit_log WHERE entity_type='EXPENSE' "
                + "AND entity_id=? AND action='DELETE'", String.class, id)).isEqualTo(actor.name());
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
        assertThat(cashControlState()).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ADMIN", "OPERATOR"})
    void cashPayableKeepsPrepaidAllocationAndTheTwoWalletBalancesSeparate(String role) throws Exception {
        Actor actor = actorFor(role);
        seedDeposit(10_000, "ADDITIONAL");
        seedDeposit(5_000, "EXPENSE_FUND");
        long payable = payable(customer, 3_000, today);
        prepaid(customer, 500);
        String before = cashControlState();
        create(actor, EXPENSE, "wallet-expense", expense(800));
        number(read(actor, "/cash/summary?date=" + today), "expectedRemaining", 10_000);
        number(petty(actor), "closingBalance", 4_200);

        ObjectNode body = payment(customer, 1_000);
        body.put("usePrepaid", true);
        body.set("allocations", allocations(payable, 1_500));
        JsonNode result = create(actor, PAYABLE, "wallet-payment", body);
        long id = result.path("id").asLong();
        number(result, "amount", 1_000);
        number(result, "prepaidUsed", 500);
        number(result, "prepaidAdded", 0);
        number(result.path("allocations").get(0), "amount", 1_500);
        assertThat(result.path("operatorName").asText()).isEqualTo(actor.name());
        assertReceipt("PURCHASE_PAYMENT", id, actor, result);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?", BigDecimal.class, payable))
                .isEqualByComparingTo("1500");
        assertThat(jdbc.queryForObject("SELECT balance FROM customer_prepaid_balances WHERE customer_id=?",
                BigDecimal.class, customer)).isEqualByComparingTo("0");
        // 新口径（2026-10-08）: 買掛の現金支払は日結の式に入れない（表示用の totalCashPayablePayments だけ残す）
        number(read(actor, "/cash/summary?date=" + today), "expectedRemaining", 10_000);
        number(read(actor, "/cash/summary?date=" + today), "totalCashPayablePayments", 1_000);
        number(petty(actor), "closingBalance", 4_200);
        number(petty(actor), "totalExpense", 800);
        assertThat(cashControlState()).isEqualTo(before);
    }

    @ParameterizedTest(name = "same expense key rejects changed {0}")
    @ValueSource(strings = {"date", "categoryId", "categoryName", "accountId", "amount", "description"})
    void everyExpenseBusinessFieldBelongsToThePersistentPayload(String field) throws Exception {
        ObjectNode body = expense(800);
        JsonNode original = create(operator, EXPENSE, "expense-payload", body);
        ObjectNode changed = body.deepCopy();
        switch (field) {
            case "date" -> changed.put(field, today.minusDays(1).toString());
            case "categoryId" -> changed.put(field, category + 100_000);
            case "categoryName" -> changed.put(field, "異なる原文");
            case "accountId" -> changed.put(field, secondAccount);
            case "amount" -> changed.put(field, 801);
            case "description" -> changed.put(field, "異なる説明");
            default -> throw new AssertionError(field);
        }
        error(command(operator, EXPENSE, "expense-payload", changed), 409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
        assertReplay(original, create(operator, EXPENSE, "expense-payload", body));
        assertThat(count("cash_expenses")).isEqualTo(1);
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
    }

    @ParameterizedTest(name = "same payment key rejects changed {0}")
    @ValueSource(strings = {"customerId", "paymentDate", "bankName", "amount", "note", "usePrepaid",
            "allocationId", "allocationAmount", "confirmationAmount", "handoverState"})
    void everyCashPaymentBusinessFieldBelongsToThePersistentPayload(String field) throws Exception {
        long payable = payable(customer, 3_000, today);
        ObjectNode body = payment(customer, 1_000);
        body.set("allocations", allocations(payable, 800));
        JsonNode original = create(operator, PAYABLE, "payment-payload", body);
        ObjectNode changed = body.deepCopy();
        switch (field) {
            case "customerId" -> changed.put(field, customer("異なる支払先"));
            case "paymentDate" -> changed.put(field, today.minusDays(1).toString());
            case "bankName" -> changed.put(field, "異なる銀行記録");
            case "amount" -> { changed.put(field, 1_001); ((ObjectNode) changed.path("cashHandover")).put("confirmationAmount", 1_001); }
            case "note" -> changed.put(field, "異なる備考");
            case "usePrepaid" -> changed.put(field, true);
            case "allocationId" -> ((ObjectNode) changed.path("allocations").get(0)).put("payableId", payable + 100_000);
            case "allocationAmount" -> ((ObjectNode) changed.path("allocations").get(0)).put("amount", 801);
            case "confirmationAmount" -> ((ObjectNode) changed.path("cashHandover")).put(field, 1_001);
            case "handoverState" -> ((ObjectNode) changed.path("cashHandover")).put(field, "NOT_DELIVERED");
            default -> throw new AssertionError(field);
        }
        error(command(operator, PAYABLE, "payment-payload", changed), 409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
        assertReplay(original, create(operator, PAYABLE, "payment-payload", body));
        assertThat(count("purchase_payments")).isEqualTo(1);
        assertThat(count("purchase_payment_allocations")).isEqualTo(1);
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
    }

    @Test
    void omittedAllocationsAutoApplyWhileExplicitEmptyAllocationsBecomePrepaid() throws Exception {
        long debt = payable(customer, 3_000, today);
        ObjectNode automatic = payment(customer, 1_000);
        automatic.remove("allocations");
        JsonNode autoResult = create(operator, PAYABLE, "automatic", automatic);
        number(autoResult.path("allocations").get(0), "payableId", debt);
        number(autoResult, "prepaidAdded", 0);
        ObjectNode explicit = automatic.deepCopy();
        explicit.set("allocations", json.createArrayNode());
        error(command(operator, PAYABLE, "automatic", explicit), 409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
        JsonNode emptyResult = create(operator, PAYABLE, "explicit-empty", explicit);
        assertThat(emptyResult.path("allocations").isEmpty()).isTrue();
        number(emptyResult, "prepaidAdded", 1_000);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?", BigDecimal.class, debt))
                .isEqualByComparingTo("1000");
        assertThat(jdbc.queryForObject("SELECT balance FROM customer_prepaid_balances WHERE customer_id=?",
                BigDecimal.class, customer)).isEqualByComparingTo("1000");
    }

    @Test
    void namespaceAndActorAreStableWhileChangedPinAndJsonFieldOrderCanReplay() throws Exception {
        ObjectNode body = expense(800);
        JsonNode original = create(operator, EXPENSE, "shared-key", body);
        create(operator, PAYABLE, "shared-key", payment(customer, 1_000));
        assertThat(count("cash_business_command_receipts")).isEqualTo(2);
        error(command(admin, EXPENSE, "shared-key", body), 409, "IDEMPOTENCY_PAYLOAD_CONFLICT");
        jdbc.update("UPDATE operators SET name='変更後DB名',pin_hash=?,pin_set_at=now() WHERE id=?",
                new BCryptPasswordEncoder().encode("8462"), operator.id());
        ObjectNode reordered = json.createObjectNode().put("pin", "8462").put("description", body.path("description").asText())
                .put("amount", 800).put("accountId", account).put("categoryName", body.path("categoryName").asText())
                .put("categoryId", category).put("date", today.toString());
        assertReplay(original, create(operator, EXPENSE, " shared-key ", reordered));
        assertThat(count("cash_expenses")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT actor_name FROM cash_business_command_receipts WHERE result_type='CASH_EXPENSE'",
                String.class)).isEqualTo(operator.name());
    }

    /**
     * 2026-10-05: 小口現金の<b>支出</b>は PIN を使わない（大王 10-03 04:21）。だから PIN の期限切れ・誤り・ロックは
     * 支出を止めない。PIN が要るのは従来どおり<b>買掛の現金払い</b>（cashHandover.pin）などの別の命令。
     */
    @Test
    void expiredWrongAndLockedPinsStillGateThePayableButNeverTheExpense() throws Exception {
        ObjectNode expense = expense(800);
        JsonNode original = create(operator, EXPENSE, "before-expiry", expense);
        jdbc.update("UPDATE operators SET pin_set_at=now()-interval '400 days' WHERE id=?", operator.id());
        // 期限切れの PIN でも、支出は記録でき、同じキーの再送は同じ結果を返す
        assertReplay(original, create(operator, EXPENSE, "before-expiry", expense));
        create(operator, EXPENSE, "expired-new", expense(801));
        // 買掛の現金払いは従来どおり止まる
        error(command(operator, PAYABLE, "expired-payment", payment(customer, 1_000)), 403, "CASH_PIN_EXPIRED");
        jdbc.update("UPDATE operators SET pin_set_at=now() WHERE id=?", operator.id());

        String before = allFinancialState();
        for (int i = 0; i < 5; i++) {
            ObjectNode body = payment(customer, 1_000);
            ((ObjectNode) body.path("cashHandover")).put("pin", "0000");
            error(command(operator, PAYABLE, "wrong-" + i, body), 401, "CASH_PIN_INVALID");
        }
        error(command(operator, PAYABLE, "locked-payment", payment(customer, 1_000)), 429, "CASH_PIN_LOCKED");
        assertThat(allFinancialState()).isEqualTo(before);
        // ロック中でも支出は記録できる（PIN を使わないので誤り回数にも数えない）
        create(operator, EXPENSE, "locked-expense", expense(802));
    }

    @Test
    void aPayableReplayStillNeedsAValidPinEvenThoughExpenseReplaysDoNot() throws Exception {
        // 支出の再送だけ PIN の期限検査を外した（#547）。それが「すべての再送」へ広がっていないことを固定する
        long debt = payable(customer, 3_000, today);
        ObjectNode body = payment(customer, 1_000);
        body.set("allocations", allocations(debt, 1_000));
        create(operator, PAYABLE, "payable-before-expiry", body);
        jdbc.update("UPDATE operators SET pin_set_at=now()-interval '400 days' WHERE id=?", operator.id());
        error(command(operator, PAYABLE, "payable-before-expiry", body), 403, "CASH_PIN_EXPIRED");
    }

    @Test
    void anExpenseFromATokenWhoseRoleWasLoweredInTheDbIsRefused() throws Exception {
        // 旧 token のクレームは OPERATOR のまま、DB では VIEWER に降格済み。支出は DB のいまの role で判定される
        jdbc.update("UPDATE operators SET role='VIEWER' WHERE id=?", operator.id());
        String before = allFinancialState();
        error(command(operator, EXPENSE, "demoted-expense", expense(800)), 403, "CASH_ROLE_REQUIRED");
        assertThat(allFinancialState()).isEqualTo(before);
    }

    @Test
    void authenticatedButDisabledOrUnknownActorsAndInvalidJwtCannotWriteOrReadMode() throws Exception {
        long expenseId = create(operator, EXPENSE, "before-disable", expense(800)).path("id").asLong();
        String before = allFinancialState();
        List<MockHttpServletRequestBuilder> unauthenticated = List.of(get(CONTEXT),
                post(EXPENSE).header("Idempotency-Key", "anonymous").content(expense(800).toString()),
                post(PAYABLE).header("Idempotency-Key", "anonymous").content(payment(customer, 1_000).toString()));
        for (var request : unauthenticated) response(request.contentType(MediaType.APPLICATION_JSON), 401);
        response(get(CONTEXT).header("Authorization", "Bearer forged"), 401);
        for (Actor denied : List.of(operator, new Actor(9_999_999L, "ghost", "不明", "ADMIN"))) {
            if (denied.id() == operator.id()) jdbc.update("UPDATE operators SET active=FALSE WHERE id=?", denied.id());
            response(signed(get(CONTEXT), denied), 401);
            // V222〔仮番〕から停止・不明の人は現金の層へ届く前に認証の入口（人ごとの世代）で落ちる。
            // 401 で何も書かれない、という守りは同じ。理由の札が SESSION_REVOKED に変わっただけ
            error(command(denied, EXPENSE, "disabled", expense(800)), 401, "SESSION_REVOKED");
            error(command(denied, PAYABLE, "disabled", payment(customer, 1_000)), 401, "SESSION_REVOKED");
            response(signed(put(EXPENSE + "/" + expenseId), denied).content(expense(900).toString()), 401);
            response(signed(delete(EXPENSE + "/" + expenseId), denied), 401);
            response(signed(patch(EXPENSE + "/" + expenseId + "/account"), denied)
                    .content(json.createObjectNode().put("accountId", secondAccount).toString()), 401);
        }
        assertThat(allFinancialState()).isEqualTo(before);
    }

    @Test
    void handoverMismatchAndForgedCashOperatorLeaveNoBusinessOrReceipt() throws Exception {
        String before = allFinancialState();
        ObjectNode mismatch = payment(customer, 1_000);
        ((ObjectNode) mismatch.path("cashHandover")).put("confirmationAmount", 999);
        error(command(operator, PAYABLE, "mismatch", mismatch), 409, "CASH_CONFIRMATION_AMOUNT_MISMATCH");
        ObjectNode spoofed = payment(customer, 1_000).put("operatorName", "forged");
        error(command(operator, PAYABLE, "spoofed", spoofed), 422, "CASH_UNKNOWN_FIELD");
        assertThat(allFinancialState()).isEqualTo(before);
    }

    @ParameterizedTest
    @ValueSource(strings = {"expense", "payable"})
    void receiptInsertFailureRollsBackBusinessAllocationsPrepaidAndCanRetry(String kind) throws Exception {
        long debt = payable(customer, 3_000, today);
        prepaid(customer, 500);
        ObjectNode body = kind.equals("expense") ? expense(800) : payment(customer, 1_000).put("usePrepaid", true);
        if (kind.equals("payable")) body.set("allocations", allocations(debt, 1_500));
        String path = kind.equals("expense") ? EXPENSE : PAYABLE;
        String before = allFinancialState();
        installReceiptFailure();
        try {
            MvcResult result = mvc.perform(command(operator, path, "receipt-failure", body)).andReturn();
            assertThat(result.getResponse().getStatus()).isBetween(500, 599);
        } finally {
            removeFailureInjection();
        }
        assertThat(allFinancialState()).isEqualTo(before);
        JsonNode created = create(operator, path, "receipt-failure", body);
        assertReplay(created, create(operator, path, "receipt-failure", body));
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
    }

    @Test
    void expenseSnapshotSurvivesCorrectionDeletionAndLaterMasterChanges() throws Exception {
        ObjectNode body = expense(800);
        JsonNode original = create(operator, EXPENSE, "expense-snapshot", body);
        long id = original.path("id").asLong();
        ObjectNode corrected = body.deepCopy();
        corrected.remove("pin");
        corrected.put("amount", 1_300).put("description", "訂正された現在値");
        response(signed(put(EXPENSE + "/" + id), operator).content(corrected.toString()), 200);
        assertReplay(original, create(operator, EXPENSE, "expense-snapshot", body));
        number(response(signed(get(EXPENSE), operator).param("date", today.toString()), 200).get(0), "amount", 1_300);
        response(signed(delete(EXPENSE + "/" + id), operator), 204);
        jdbc.update("UPDATE expense_accounts SET name='後から変更した科目名' WHERE id=?", account);
        assertReplay(original, create(operator, EXPENSE, "expense-snapshot", body));
        assertThat(count("cash_expenses")).isZero();
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
    }

    @Test
    void originalCustomerPayloadAndNullDateReplayAfterTwoMergesWithoutReallocation() throws Exception {
        long middle = customer("最初の統合先");
        long survivor = customer("次の統合先");
        jdbc.update("UPDATE customers SET merged_into_customer_id=?,merged_at=now() WHERE id=?", middle, customer);
        ObjectNode body = payment(customer, 1_000);
        body.remove("paymentDate");
        JsonNode original = create(operator, PAYABLE, "merged-customer", body);
        number(original, "customerId", middle);
        number(original, "prepaidAdded", 1_000);
        // Equivalent persisted identity changes to a customer merge, without
        // invoking unrelated customer/UI workflows in this receipt test.
        jdbc.update("UPDATE customers SET merged_into_customer_id=?,merged_at=now() WHERE id=?", survivor, middle);
        jdbc.update("UPDATE purchase_payments SET customer_id=?,customer_name='次の統合先' WHERE id=?",
                survivor, original.path("id").asLong());
        jdbc.update("UPDATE customer_prepaid_balances SET customer_id=? WHERE customer_id=?", survivor, middle);
        long newDebt = payable(survivor, 5_000, today);
        String before = allFinancialState();
        assertReplay(original, create(operator, PAYABLE, "merged-customer", body));
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?", BigDecimal.class, newDebt))
                .isEqualByComparingTo("0");
        assertThat(allFinancialState()).isEqualTo(before);
    }

    @Test
    void paymentSnapshotSurvivesBusinessVoidWithoutReintroducingCashOrAllocations() throws Exception {
        long debt = payable(customer, 3_000, today);
        ObjectNode body = payment(customer, 1_000);
        body.set("allocations", allocations(debt, 1_000));
        JsonNode original = create(admin, PAYABLE, "voided-payment", body);
        response(signed(post(PAYABLE + "/" + original.path("id").asLong() + "/void"), admin), 200);
        String afterVoid = allFinancialState();
        assertReplay(original, create(admin, PAYABLE, "voided-payment", body));
        assertThat(allFinancialState()).isEqualTo(afterVoid);
        assertThat(jdbc.queryForObject("SELECT status FROM purchase_payments WHERE id=?", String.class,
                original.path("id").asLong())).isEqualTo("VOIDED");
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?", BigDecimal.class, debt))
                .isEqualByComparingTo("0");
    }

    @ParameterizedTest
    @ValueSource(strings = {"expense", "payable"})
    void concurrentSameKeyWaitsForCommitAndHasOnlyOneDurableBusinessEffect(String kind) throws Exception {
        ObjectNode body = kind.equals("expense") ? expense(800) : payment(customer, 1_000);
        String path = kind.equals("expense") ? EXPENSE : PAYABLE;
        CountDownLatch firstReturned = new CountDownLatch(1);
        CountDownLatch allowCommit = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<JsonNode> first = pool.submit(() -> new TransactionTemplate(transactionManager).execute(status -> {
                try {
                    JsonNode result = create(operator, path, "concurrent", body);
                    firstReturned.countDown();
                    await(allowCommit);
                    return result;
                } catch (Exception failure) { throw new IllegalStateException(failure); }
            }));
            assertThat(firstReturned.await(10, TimeUnit.SECONDS)).isTrue();
            Future<JsonNode> second = pool.submit(() -> create(operator, path, "concurrent", body));
            assertThatThrownBy(() -> second.get(500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            allowCommit.countDown();
            assertReplay(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS));
        } finally {
            allowCommit.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
        }
        assertThat(count(kind.equals("expense") ? "cash_expenses" : "purchase_payments")).isEqualTo(1);
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
        assertNoCashControlFacts();
    }

    @Test
    void baselineCannotOvertakeAnUncommittedTwoWalletExpense() throws Exception {
        grantFundManager(admin);
        CountDownLatch wrote = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> expense = pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                try {
                    create(operator, EXPENSE, "before-baseline", expense(800));
                    wrote.countDown();
                    await(commit);
                } catch (Exception failure) { throw new IllegalStateException(failure); }
            }));
            assertThat(wrote.await(10, TimeUnit.SECONDS)).isTrue();
            Future<JsonNode> baseline = pool.submit(() -> baseline("baseline-after-expense"));
            assertThatThrownBy(() -> baseline.get(500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            commit.countDown();
            expense.get(15, TimeUnit.SECONDS);
            baseline.get(15, TimeUnit.SECONDS);
        } finally {
            commit.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
        }
        assertThat(count("cash_expenses")).isEqualTo(1);
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
        assertThat(count("cash_control_periods")).isEqualTo(3);
        assertThat(count("cash_events")).isZero();
        assertThat(count("cash_postings")).isZero();
    }

    @Test
    void commandLosingBaselineRaceUsesCashControlGuardInsteadOfWritingTwoWalletFacts() throws Exception {
        grantFundManager(admin);
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<?> baseline = pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(status -> {
                try {
                    baseline("baseline-wins");
                    started.countDown();
                    await(commit);
                } catch (Exception failure) { throw new IllegalStateException(failure); }
            }));
            assertThat(started.await(10, TimeUnit.SECONDS)).isTrue();
            Future<JsonNode> expense = pool.submit(() -> response(command(operator, EXPENSE, "after-baseline", expense(800)), 409));
            assertThatThrownBy(() -> expense.get(500, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
            commit.countDown();
            baseline.get(15, TimeUnit.SECONDS);
            assertThat(expense.get(15, TimeUnit.SECONDS).path("code").asText()).isEqualTo("CASH_BASELINE_REQUIRED");
        } finally {
            commit.countDown();
            pool.shutdownNow();
            assertThat(pool.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
        }
        assertThat(count("cash_expenses")).isZero();
        assertThat(count("cash_business_command_receipts")).isZero();
        assertThat(count("cash_control_periods")).isEqualTo(3);
    }

    @Test
    void completedTwoWalletCommandsReplayAfterCutoverWithoutCreatingOldCashEvents() throws Exception {
        ObjectNode expense = expense(800);
        ObjectNode payment = payment(customer, 1_000);
        JsonNode firstExpense = create(operator, EXPENSE, "cross-mode-expense", expense);
        JsonNode firstPayment = create(operator, PAYABLE, "cross-mode-payable", payment);
        grantFundManager(admin);
        baseline("switch-mode");
        String before = allFinancialState();
        for (Actor actor : List.of(admin, operator)) {
            JsonNode context = read(actor, CONTEXT);
            assertThat(context.path("mode").asText()).isEqualTo("CASH_CONTROL");
            assertThat(strings(context.path("allowedActions")))
                    .contains("CORRECT_PETTY_EXPENSE", "DELETE_PETTY_EXPENSE");
        }
        assertReplay(firstExpense, create(operator, EXPENSE, "cross-mode-expense", expense));
        assertReplay(firstPayment, create(operator, PAYABLE, "cross-mode-payable", payment));
        assertThat(allFinancialState()).isEqualTo(before);
    }

    @Test
    void existingCashControlPathKeepsEventsCustodyCapabilityAndOldPinSemantics() throws Exception {
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                + "VALUES ('PETTY_CASH',?,?,'DAILY','OPEN')", today, today);
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? WHERE account_code='PETTY_CASH'", operator.id());
        jdbc.update("UPDATE operators SET pin_set_at=now()-interval '400 days' WHERE id=?", operator.id());
        ObjectNode body = expense(800);
        JsonNode original = create(operator, EXPENSE, "old-petty", body);
        assertThat(original.path("cashPayoutEventId").isIntegralNumber()).isTrue();
        assertThat(original.path("cashFactImmutable").asBoolean()).isTrue();
        assertThat(create(operator, EXPENSE, "old-petty", body)).isEqualTo(original);
        assertThat(count("cash_business_command_receipts")).isZero();
        assertThat(count("cash_events")).isEqualTo(1);
        assertThat(count("cash_postings")).isEqualTo(1);
        error(command(admin, EXPENSE, "wrong-custodian", body), 403, "CASH_CUSTODIAN_REQUIRED");
        error(command(operator, PAYABLE, "old-no-capability", payment(customer, 1_000)), 403, "CASH_FUND_MANAGE_REQUIRED");
        error(signed(delete(EXPENSE + "/" + original.path("id").asLong()), operator), 409, "CASH_EXPENSE_CASH_FACT_IMMUTABLE");
        assertThat(count("cash_expenses")).isEqualTo(1);
    }

    @Test
    void receiptsCannotBeUpdatedDeletedOrDuplicatedAndNeverStorePin() throws Exception {
        JsonNode created = create(operator, EXPENSE, "immutable-receipt", expense(800));
        long id = created.path("id").asLong();
        String original = jdbc.queryForObject("SELECT to_jsonb(r)::text FROM cash_business_command_receipts r", String.class);
        assertThatThrownBy(() -> jdbc.update("UPDATE cash_business_command_receipts SET actor_name='tamper'"))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update("DELETE FROM cash_business_command_receipts"))
                .isInstanceOf(DataAccessException.class);
        assertThatThrownBy(() -> jdbc.update("INSERT INTO cash_business_command_receipts "
                + "(command_namespace,idempotency_key,actor_operator_id,actor_role,payload_sha256,result_type,result_id,result_snapshot) "
                + "SELECT command_namespace,idempotency_key,actor_operator_id,actor_role,payload_sha256,result_type,result_id,result_snapshot "
                + "FROM cash_business_command_receipts"))
                .isInstanceOf(DataAccessException.class);
        assertThat(jdbc.queryForObject("SELECT to_jsonb(r)::text FROM cash_business_command_receipts r", String.class)).isEqualTo(original);
        String snapshot = jdbc.queryForObject("SELECT result_snapshot::text FROM cash_business_command_receipts", String.class);
        assertThat(snapshot).doesNotContain("\"pin\"");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM information_schema.columns WHERE table_schema='public' "
                + "AND table_name='cash_business_command_receipts' AND column_name LIKE '%pin%'", Integer.class)).isZero();
        response(signed(delete(EXPENSE + "/" + id), operator), 204);
        assertThat(count("cash_business_command_receipts")).isEqualTo(1);
    }

    @Test
    void missingExpenseAccountRetainsExistingUnclassifiedFallbackAndGhostPayableIsNotPaid() throws Exception {
        ObjectNode body = expense(800).put("accountId", 9_999_999L).put("categoryName", "未登録科目試験");
        JsonNode expense = create(operator, EXPENSE, "stale-account", body);
        assertThat(expense.path("accountId").isNull() || expense.path("accountId").isMissingNode()).isTrue();
        long ghost = payable(customer, 3_000, today);
        jdbc.update("UPDATE slips SET status='VOID' WHERE id=(SELECT slip_id FROM purchase_payables WHERE id=?)", ghost);
        ObjectNode manual = payment(customer, 1_000);
        manual.set("allocations", allocations(ghost, 1_000));
        int code = mvc.perform(command(operator, PAYABLE, "ghost-manual", manual)).andReturn().getResponse().getStatus();
        assertThat(code).isBetween(400, 499);
        assertThat(count("purchase_payments")).isZero();
        ObjectNode automatic = payment(customer, 1_000);
        automatic.remove("allocations");
        JsonNode payment = create(operator, PAYABLE, "ghost-automatic", automatic);
        assertThat(payment.path("allocations").isEmpty()).isTrue();
        number(payment, "prepaidAdded", 1_000);
        assertThat(jdbc.queryForObject("SELECT paid_amount FROM purchase_payables WHERE id=?", BigDecimal.class, ghost))
                .isEqualByComparingTo("0");
        assertNoCashControlFacts();
    }

    private Actor actorFor(String role) { return "ADMIN".equals(role) ? admin : operator; }

    private Actor actor(String role) {
        String code = "two-wallet-" + SEQUENCE.incrementAndGet();
        String name = "DB現役" + code;
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash,pin_set_at) "
                + "VALUES (?,?,?,TRUE,?,now()) RETURNING id", Long.class, name, code, role, PIN_HASH);
        return new Actor(id, code, name, role);
    }

    private long customer(String name) {
        return jdbc.queryForObject("INSERT INTO customers(name) VALUES (?) RETURNING id", Long.class,
                name + SEQUENCE.incrementAndGet());
    }

    private long account(String name) {
        return jdbc.queryForObject("INSERT INTO expense_accounts(code,major_category,name,is_active) "
                + "VALUES (?,'試験',?,TRUE) RETURNING id", Long.class, "TW" + SEQUENCE.incrementAndGet(), name);
    }

    private long payable(long customerId, long amount, LocalDate due) {
        long slip = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                + "VALUES (nextval('slip_no_seq'),?,?, '試験支払先',1,?,0,'PURCHASE','LEDGER_CONFIRMED','MONTHLY',0) RETURNING id",
                Long.class, today.atTime(10, 0), customerId, amount);
        return jdbc.queryForObject("INSERT INTO purchase_payables(slip_id,customer_id,customer_name,due_date,amount,paid_amount,status) "
                + "VALUES (?,?,'試験支払先',?,?,0,'UNPAID') RETURNING id", Long.class, slip, customerId, due, amount);
    }

    private void prepaid(long customerId, long amount) {
        jdbc.update("INSERT INTO customer_prepaid_balances(customer_id,balance) VALUES (?,?)", customerId, amount);
    }

    private void seedDeposit(long amount, String type) {
        jdbc.update("INSERT INTO cash_deposits(deposit_date,deposit_time,amount,deposit_type,operator_name,notes) "
                + "VALUES (?,now(),?,?,'試験準備','二財布の原残高')", today, amount, type);
    }

    private ObjectNode expense(long amount) {
        return json.createObjectNode().put("date", today.toString()).put("categoryId", category)
                .put("categoryName", "申告時カテゴリ").put("accountId", account).put("amount", amount)
                .put("description", "原文の説明").put("pin", PIN);
    }

    private ObjectNode payment(long customerId, long amount) {
        ObjectNode body = json.createObjectNode().put("customerId", customerId).put("paymentDate", today.toString())
                .put("method", "CASH").put("bankName", "保存対象メモ").put("amount", amount)
                .put("note", "原文の備考").put("usePrepaid", false);
        body.set("allocations", json.createArrayNode());
        body.set("cashHandover", json.createObjectNode().put("confirmationAmount", amount)
                .put("handoverState", "CASH_DELIVERED").put("pin", PIN));
        return body;
    }

    private ArrayNode allocations(long payable, long amount) {
        return json.createArrayNode().add(json.createObjectNode().put("payableId", payable).put("amount", amount));
    }

    private MockHttpServletRequestBuilder signed(MockHttpServletRequestBuilder builder, Actor actor) {
        return builder.header("Authorization", "Bearer " + auth.getJwtUtil().generateToken(
                actor.id(), "stale-token-name", actor.role(), epoch.currentFresh())).contentType(MediaType.APPLICATION_JSON);
    }

    private MockHttpServletRequestBuilder command(Actor actor, String path, String key, ObjectNode body) {
        return signed(post(path), actor).header("Idempotency-Key", key).content(body.toString());
    }

    private JsonNode create(Actor actor, String path, String key, ObjectNode body) throws Exception {
        return response(command(actor, path, key, body), 201);
    }

    private JsonNode read(Actor actor, String path) throws Exception { return response(signed(get(path), actor), 200); }

    private JsonNode response(MockHttpServletRequestBuilder request, int expected) throws Exception {
        MvcResult result = mvc.perform(request).andReturn();
        assertThat(result.getResponse().getStatus()).as("%s %s: %s", request, expected,
                result.getResponse().getContentAsString()).isEqualTo(expected);
        byte[] content = result.getResponse().getContentAsByteArray();
        return content.length == 0 ? json.getNodeFactory().nullNode() : json.readTree(content);
    }

    private void error(MockHttpServletRequestBuilder request, int status, String code) throws Exception {
        assertThat(response(request, status).path("code").asText()).isEqualTo(code);
    }

    private JsonNode petty(Actor actor) throws Exception {
        return response(signed(get("/cash/petty-cash"), actor).param("year", Integer.toString(today.getYear()))
                .param("month", Integer.toString(today.getMonthValue())), 200);
    }

    private void assertReplay(JsonNode original, JsonNode replay) {
        assertThat(original.path("cashCommandDisposition").asText()).isEqualTo("CREATED");
        assertThat(replay.path("cashCommandDisposition").asText()).isEqualTo("REPLAYED_SNAPSHOT");
        assertThat(withoutDisposition(replay)).isEqualTo(withoutDisposition(original));
    }

    private ObjectNode withoutDisposition(JsonNode node) {
        ObjectNode copy = node.deepCopy();
        copy.remove("cashCommandDisposition");
        return copy;
    }

    private void assertReceipt(String type, long resultId, Actor actor, JsonNode original) throws Exception {
        JsonNode receipt = json.readTree(jdbc.queryForObject("SELECT to_jsonb(r)::text FROM cash_business_command_receipts r "
                + "WHERE result_type=? AND result_id=?", String.class, type, resultId));
        number(receipt, "actor_operator_id", actor.id());
        assertThat(receipt.path("actor_login_code").asText()).isEqualTo(actor.code());
        assertThat(receipt.path("actor_name").asText()).isEqualTo(actor.name());
        assertThat(receipt.path("actor_role").asText()).isEqualTo(actor.role());
        number(receipt, "payload_version", 1);
        assertThat(receipt.path("payload_sha256").asText()).matches("[0-9a-f]{64}");
        assertThat(withoutDisposition(receipt.path("result_snapshot"))).isEqualTo(withoutDisposition(original));
    }

    private List<String> strings(JsonNode array) {
        assertThat(array.isArray()).isTrue();
        List<String> result = new ArrayList<>();
        array.forEach(value -> result.add(value.asText()));
        return result;
    }

    private void number(JsonNode node, String field, long value) {
        assertThat(node.path(field).isNumber()).as("numeric %s", field).isTrue();
        assertThat(node.path(field).decimalValue()).as(field).isEqualByComparingTo(BigDecimal.valueOf(value));
    }

    private long count(String table) { return jdbc.queryForObject("SELECT count(*) FROM " + table, Long.class); }

    private String cashControlState() {
        return jdbc.queryForObject("SELECT jsonb_build_object("
                + "'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM cash_events e),"
                + "'postings',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM cash_postings p),"
                + "'periods',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM cash_control_periods c),"
                + "'states',(SELECT jsonb_agg(to_jsonb(s) ORDER BY account_code) FROM cash_account_states s))::text", String.class);
    }

    private String allFinancialState() {
        return jdbc.queryForObject("SELECT jsonb_build_object("
                + "'expenses',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM cash_expenses e),"
                + "'payments',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM purchase_payments p),"
                + "'allocations',(SELECT jsonb_agg(to_jsonb(a) ORDER BY id) FROM purchase_payment_allocations a),"
                + "'payables',(SELECT jsonb_agg(to_jsonb(d) ORDER BY id) FROM purchase_payables d),"
                + "'prepaid',(SELECT jsonb_agg(to_jsonb(b) ORDER BY customer_id) FROM customer_prepaid_balances b),"
                + "'receipts',(SELECT jsonb_agg(to_jsonb(r) ORDER BY id) FROM cash_business_command_receipts r),"
                + "'events',(SELECT jsonb_agg(to_jsonb(e) ORDER BY id) FROM cash_events e),"
                + "'postings',(SELECT jsonb_agg(to_jsonb(p) ORDER BY id) FROM cash_postings p),"
                + "'periods',(SELECT jsonb_agg(to_jsonb(c) ORDER BY id) FROM cash_control_periods c),"
                + "'states',(SELECT jsonb_agg(to_jsonb(s) ORDER BY account_code) FROM cash_account_states s))::text", String.class);
    }

    private void assertNoCashControlFacts() {
        assertThat(count("cash_events")).isZero();
        assertThat(count("cash_postings")).isZero();
        assertThat(count("cash_control_periods")).isZero();
    }

    private void installReceiptFailure() {
        jdbc.execute("CREATE FUNCTION two_wallet_fail_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ "
                + "BEGIN RAISE EXCEPTION 'Test-only failure after business write before receipt'; END; $$");
        jdbc.execute("CREATE TRIGGER two_wallet_fail_receipt BEFORE INSERT ON cash_business_command_receipts "
                + "FOR EACH ROW EXECUTE FUNCTION two_wallet_fail_receipt()");
    }

    private void grantFundManager(Actor actor) {
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,'CASH_FUND_MANAGE','試験baselineのみ')",
                actor.code());
    }

    private JsonNode baseline(String key) throws Exception {
        ObjectNode body = json.createObjectNode().put("purchaseCustodianOperatorId", operator.id())
                .put("pettyCustodianOperatorId", operator.id()).put("reason", "試験DB限定の切替").put("pin", PIN);
        return response(command(admin, "/cash-control/cutover/baseline-start", key, body), 200);
    }

    private void await(CountDownLatch latch) {
        try {
            if (!latch.await(15, TimeUnit.SECONDS)) throw new AssertionError("transaction rendezvous timed out");
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new AssertionError(interrupted);
        }
    }

    private record Actor(long id, String code, String name, String role) { }

    /** May also be supplied with -Dcontext.initializer.classes; never changes auth properties. */
    public static final class SchedulerOnlyInitializer implements ApplicationContextInitializer<ConfigurableApplicationContext> {
        public SchedulerOnlyInitializer() { }

        @Override
        public void initialize(ConfigurableApplicationContext context) {
            context.addBeanFactoryPostProcessor(factory -> {
                if (factory.containsSingleton(SCHEDULER)) {
                    throw new IllegalStateException("Scheduled processor initialized before test isolation");
                }
                BeanDefinitionRegistry registry = (BeanDefinitionRegistry) factory;
                if (registry.containsBeanDefinition(SCHEDULER)) registry.removeBeanDefinition(SCHEDULER);
            });
        }
    }
}
