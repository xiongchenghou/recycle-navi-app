package com.scrapmetalrecycling.integration;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.LocalDate;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-business-petty-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(FixedBusinessDayClock.class)
class CashBusinessPettyPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("cash_business_petty")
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

    @Test
    void firstPettyExpenseLazyCreatesCurrentPeriodAndReplayCreatesNone() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertOperator("petty-lazy-period-operator", "1234");
        CashClosingPostgresFixtures.completedBaselineOnly(jdbc, transactionManager, operatorId,
                today.minusMonths(1).with(java.time.temporal.TemporalAdjusters.lastDayOfMonth()),
                "petty-lazy-" + UUID.randomUUID());
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", operatorId);
        String key = "petty-lazy-period-" + UUID.randomUUID();
        String body = """
                {
                  "date": "%s",
                  "categoryName": "初回小口",
                  "amount": 700,
                  "description": "lazy period",
                  "pin": "1234"
                }
                """.formatted(today);

        try {
            String first = performExpense(operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString();
            assertThat(jdbc.queryForMap("SELECT period_start,period_end,state,"
                            + "opened_from_close_version_id FROM cash_control_periods "
                            + "WHERE account_code='PETTY_CASH' AND state='OPEN'"))
                    .containsEntry("period_start", java.sql.Date.valueOf(today))
                    .containsEntry("period_end", java.sql.Date.valueOf(today))
                    .containsEntry("state", "OPEN");
            assertThat(jdbc.queryForObject("SELECT opened_from_close_version_id IS NOT NULL "
                    + "FROM cash_control_periods WHERE account_code='PETTY_CASH' AND state='OPEN'",
                    Boolean.class)).isTrue();

            jdbc.update("DELETE FROM cash_control_periods WHERE account_code='PETTY_CASH' AND state='OPEN'");
            int beforeReplay = jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class);
            assertThat(performExpense(operatorId, key, body)
                    .andExpect(status().isCreated())
                    .andReturn().getResponse().getContentAsString()).isEqualTo(first);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_control_periods", Integer.class))
                    .isEqualTo(beforeReplay);
        } finally {
            jdbc.execute("TRUNCATE TABLE cash_control_periods CASCADE");
        }
    }

    @Test
    void pettyExpenseCreateAndCashPayoutAreOneIdempotentTransaction() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertOperator("petty-cash-operator", "1234");
        openPetty(today, operatorId);
        String body = """
                {
                  "date": "%s",
                  "categoryName": "高速道路代",
                  "amount": 800,
                  "description": "現場移動",
                  "pin": "1234"
                }
                """.formatted(today);

        String first = performExpense(operatorId, "petty-expense-1", body)
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").isNumber())
                .andReturn().getResponse().getContentAsString();
        String replay = performExpense(operatorId, "petty-expense-1", body)
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();

        assertThat(replay).isEqualTo(first);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses WHERE category_name='高速道路代'",
                Integer.class)).isOne();
        Long expenseId = jdbc.queryForObject("SELECT id FROM cash_expenses WHERE category_name='高速道路代'",
                Long.class);
        assertThat(jdbc.queryForObject("SELECT operator_name FROM cash_expenses WHERE id=?",
                String.class, expenseId)).isEqualTo("DB小口担当");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                        + "WHERE event_type='PETTY_EXPENSE_PAID_OUT' AND source_type='CASH_EXPENSE' "
                        + "AND source_id=? AND amount=800",
                Integer.class, Long.toString(expenseId))).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e ON e.id=p.event_id "
                        + "WHERE e.source_type='CASH_EXPENSE' AND e.source_id=? "
                        + "AND p.account_code='PETTY_CASH' AND p.signed_amount=-800",
                Integer.class, Long.toString(expenseId))).isOne();

        int eventsAfterFirst = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsAfterFirst = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);
        String differentExpenseDate = body.replace(today.toString(), today.minusDays(1).toString());
        performExpense(operatorId, "petty-expense-1", differentExpenseDate)
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_PAYLOAD_CONFLICT"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses WHERE id=?",
                Integer.class, expenseId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsAfterFirst);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsAfterFirst);
    }

    @Test
    void concurrentSameKeyPettyCreateCommitsExactlyOneExpenseEventAndPostingWithoutOrphan()
            throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertOperator("petty-concurrent-operator", "1234");
        openPetty(today, operatorId);
        String body = """
                {
                  "date": "%s",
                  "categoryName": "並行小口費",
                  "amount": 900,
                  "description": "同一キー並行作成",
                  "pin": "1234"
                }
                """.formatted(today);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            java.util.concurrent.Callable<org.springframework.test.web.servlet.MvcResult> call = () -> {
                ready.countDown();
                if (!start.await(10, TimeUnit.SECONDS)) {
                    throw new AssertionError("concurrent petty create start timed out");
                }
                return performExpense(operatorId, "petty-concurrent-same-key", body).andReturn();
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

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses "
                + "WHERE description='同一キー並行作成'", Integer.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events e JOIN cash_expenses x "
                + "ON e.source_type='CASH_EXPENSE' AND e.source_id=x.id::text "
                + "WHERE x.description='同一キー並行作成' AND e.event_type='PETTY_EXPENSE_PAID_OUT'",
                Integer.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings p JOIN cash_events e "
                + "ON e.id=p.event_id JOIN cash_expenses x ON e.source_type='CASH_EXPENSE' "
                + "AND e.source_id=x.id::text WHERE x.description='同一キー並行作成' "
                + "AND p.account_code='PETTY_CASH' AND p.signed_amount=-900",
                Integer.class)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses x LEFT JOIN cash_events e "
                + "ON e.source_type='CASH_EXPENSE' AND e.source_id=x.id::text "
                + "WHERE x.description='同一キー並行作成' AND e.id IS NULL", Integer.class)).isZero();
    }

    @Test
    void eventBackedExpenseAllowsReportingEditsButRejectsAmountDateAndDelete() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        // 2026-10-05 から小口の支出の日付は「今日」だけ通る（PettyExpenseDateGuard）。以前は today-3 の会計日付で作れた
        LocalDate accountingDate = today;
        long operatorId = insertOperator("petty-mutation-operator", "1234");
        openPetty(today, operatorId);
        performExpense(operatorId, "petty-mutation-create", """
                {"date":"%s","categoryName":"雑費","amount":1200,
                 "description":"作成時摘要","pin":"1234"}
                """.formatted(accountingDate)).andExpect(status().isCreated());
        long expenseId = jdbc.queryForObject("SELECT id FROM cash_expenses WHERE description='作成時摘要'",
                Long.class);
        Long accountId = jdbc.queryForObject("SELECT id FROM expense_accounts ORDER BY id LIMIT 1",
                Long.class);
        String accountName = jdbc.queryForObject("SELECT name FROM expense_accounts WHERE id=?",
                String.class, accountId);
        int eventsAfterCreate = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
        int postingsAfterCreate = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);

        performExpenseUpdate(operatorId, expenseId, """
                {"date":"%s","categoryName":"駐車場代","amount":1200,
                 "accountId":%d,"description":"分類と摘要だけ訂正"}
                """.formatted(accountingDate, accountId))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.categoryName").value(accountName))
                .andExpect(jsonPath("$.accountId").value(accountId))
                .andExpect(jsonPath("$.description").value("分類と摘要だけ訂正"));

        performExpense(operatorId, "petty-mutation-create", """
                {"date":"%s","categoryName":"再送時の別分類","accountId":null,
                 "amount":1200,"description":"再送時の別摘要","pin":"1234"}
                """.formatted(accountingDate))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.id").value(expenseId))
                .andExpect(jsonPath("$.categoryName").value(accountName))
                .andExpect(jsonPath("$.accountId").value(accountId))
                .andExpect(jsonPath("$.description").value("分類と摘要だけ訂正"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses WHERE id=?",
                Integer.class, expenseId)).isOne();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                .isEqualTo(eventsAfterCreate);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                .isEqualTo(postingsAfterCreate);

        performExpenseUpdate(operatorId, expenseId, """
                {"date":"%s","categoryName":"駐車場代","amount":1300,
                 "description":"金額改ざん"}
                """.formatted(accountingDate))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_CASH_FACT_IMMUTABLE"));
        performExpenseUpdate(operatorId, expenseId, """
                {"date":"%s","categoryName":"駐車場代","amount":1200,
                 "description":"日付改ざん"}
                """.formatted(accountingDate.minusDays(1)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_CASH_FACT_IMMUTABLE"));
        mvc.perform(delete("/cash/expenses/{id}", expenseId)
                        .requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "DB小口担当")
                        .requestAttr("role", "ADMIN"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CASH_EXPENSE_CASH_FACT_IMMUTABLE"));

        assertThat(jdbc.queryForObject("SELECT amount FROM cash_expenses WHERE id=?",
                Long.class, expenseId)).isEqualTo(1200L);
        assertThat(jdbc.queryForObject("SELECT expense_date FROM cash_expenses WHERE id=?",
                LocalDate.class, expenseId)).isEqualTo(accountingDate);
    }

    @Test
    void historicalExpenseWithoutCashEventKeepsLegacyAmountDateEditAndDeleteSemantics()
            throws Exception {
        LocalDate oldDate = FixedBusinessDayClock.TODAY.minusDays(30);
        LocalDate correctedDate = oldDate.plusDays(1);
        long operatorId = insertOperator("petty-historical-operator", "1234");
        long expenseId = jdbc.queryForObject("INSERT INTO cash_expenses(expense_date,category_name,"
                        + "amount,description,operator_name) VALUES (?, '旧雑費', 500, '旧摘要', '旧担当') "
                        + "RETURNING id", Long.class, oldDate);

        performExpenseUpdate(operatorId, expenseId, """
                {"date":"%s","categoryName":"訂正雑費","amount":700,
                 "description":"訂正摘要"}
                """.formatted(correctedDate))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.amount").value(700))
                .andExpect(jsonPath("$.expenseDate").value(correctedDate.toString()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events "
                        + "WHERE source_type='CASH_EXPENSE' AND source_id=?",
                Integer.class, Long.toString(expenseId))).isZero();

        mvc.perform(delete("/cash/expenses/{id}", expenseId)
                        .requestAttr("operatorId", operatorId)
                        .requestAttr("operatorName", "DB小口担当")
                        .requestAttr("role", "ADMIN"))
                .andExpect(status().isNoContent());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses WHERE id=?",
                Integer.class, expenseId)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log "
                        + "WHERE entity_type='EXPENSE' AND entity_id=? AND action IN ('UPDATE','DELETE')",
                Integer.class, expenseId)).isEqualTo(2);
    }

    @Test
    void nullPettyCommandFactsReturnStableErrorsWithoutExpenseOrCashWrite() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertOperator("petty-null-boundary-operator", "1234");
        openPetty(today, operatorId);
        String[] bodies = {
                "null",
                "{\"date\":null,\"amount\":500,\"pin\":\"1234\"}",
                "{\"date\":\"2026-08-28\",\"amount\":null,\"pin\":\"1234\"}"
        };
        String[] errors = {
                "CASH_BODY_REQUIRED", "CASH_EXPENSE_DATE_REQUIRED",
                "CASH_AMOUNT_INVALID"
        };

        for (int index = 0; index < bodies.length; index++) {
            int expensesBefore = jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class);
            int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);
            int postingsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class);
            performExpense(operatorId, "petty-null-" + index, bodies[index])
                    .andExpect(status().isUnprocessableEntity())
                    .andExpect(jsonPath("$.code").value(errors[index]));
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses", Integer.class))
                    .isEqualTo(expensesBefore);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class))
                    .isEqualTo(eventsBefore);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_postings", Integer.class))
                    .isEqualTo(postingsBefore);
        }
    }

    /**
     * 大王 2026-10-03 04:21「备用金、小口账这里头什么 PIN 码这些乱七八糟的都给我删掉」・10-05 総司令転達。
     * 支出の記録は<b>ログイン中の本人（DB の現役の担当者）</b>で帰属する。PIN は要らない。
     * 古い前端が PIN を付けて送っても<b>検証しない（無視する）</b> —— 後端を先に出しても古い前端が壊れないように。
     */
    @Test
    void pettyExpenseNeedsNoPinAndAnyPinSentIsIgnored() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long operatorId = insertOperator("petty-no-pin-operator", "1234");
        openPetty(today, operatorId);
        int eventsBefore = jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class);

        performExpense(operatorId, "petty-no-pin-" + UUID.randomUUID(), """
                {"date":"%s","categoryName":"PIN無し","amount":300,"description":"PIN 無しで記録"}
                """.formatted(today))
                .andExpect(status().isCreated());
        // 間違った PIN を付けて送っても止まらない（検証しない）
        performExpense(operatorId, "petty-wrong-pin-" + UUID.randomUUID(), """
                {"date":"%s","categoryName":"古い前端","amount":400,"description":"古い前端の PIN","pin":"9999"}
                """.formatted(today))
                .andExpect(status().isCreated());

        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_events", Integer.class)).isEqualTo(eventsBefore + 2);
        // 誰の記録か: トークンの名前ではなく DB の現役の担当者（requireBusinessActor）
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_expenses WHERE operator_name = 'DB小口担当' "
                + "AND description IN ('PIN 無しで記録','古い前端の PIN')", Integer.class)).isEqualTo(2);
    }

    private org.springframework.test.web.servlet.ResultActions performExpenseUpdate(
            long operatorId, long expenseId, String body) throws Exception {
        return mvc.perform(put("/cash/expenses/{id}", expenseId)
                .requestAttr("operatorId", operatorId)
                .requestAttr("operatorName", "DB小口担当")
                .requestAttr("role", "ADMIN")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private org.springframework.test.web.servlet.ResultActions performExpense(
            long operatorId, String key, String body) throws Exception {
        return mvc.perform(post("/cash/expenses")
                .header("Idempotency-Key", key)
                .requestAttr("operatorId", operatorId)
                .requestAttr("operatorName", "stale-token-name")
                .requestAttr("role", "OPERATOR")
                .contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private long insertOperator(String loginCode, String pin) {
        return jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('DB小口担当',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, loginCode, new BCryptPasswordEncoder().encode(pin));
    }

    private void openPetty(LocalDate businessDate, long custodianId) {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code='PETTY_CASH'", custodianId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PETTY_CASH',?,?, 'DAILY','OPEN') ON CONFLICT DO NOTHING",
                businessDate, businessDate);
    }
}
