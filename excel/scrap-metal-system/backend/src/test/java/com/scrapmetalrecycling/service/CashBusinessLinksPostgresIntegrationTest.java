package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.PayablePaymentDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashExpense;
import com.scrapmetalrecycling.entity.OperatorCapability;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;
import com.scrapmetalrecycling.integration.FixedBusinessDayClock;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import javax.sql.DataSource;
import java.io.PrintWriter;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.SQLFeatureNotSupportedException;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.logging.Logger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false",
        "app.auth.jwt-secret=cash-business-links-test-only-secret-do-not-use",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false"
})
@AutoConfigureMockMvc
@Import(FixedBusinessDayClock.class)
class CashBusinessLinksPostgresIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15.18-alpine")
            .withDatabaseName("cash_business_links").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired ObjectMapper objectMapper;
    @Autowired SlipService slipService;
    @Autowired PayableService payableService;
    @Autowired CashManagementService cashManagementService;

    @BeforeEach
    void resetBusinessAndCashFacts() {
        jdbc.update("UPDATE cash_account_states SET pending_custody_handover_id=NULL");
        jdbc.execute("TRUNCATE TABLE cash_control_periods,cash_events,cash_transfers,"
                + "cash_action_approvals,slips,purchase_payments,cash_expenses,customers CASCADE");
        jdbc.update("UPDATE cash_account_states SET last_event_seq=0,version=0,"
                + "current_custodian_operator_id=NULL,pending_custody_handover_id=NULL");
    }

    @Test
    void realBusinessWritesAndReadsExposeExactPayoutReturnAndHistoricalAbsence() throws Exception {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long actorId = insertFundManager("business-link-actor");
        openAccounts(today, actorId);
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('リンク実在客') RETURNING id", Long.class);

        long orderId = insertCashOrder(today, 750001, 1_100, "リンク注文客");
        long historicalOrderId = insertCashOrder(today, 750002, 1_200, "リンク履歴注文客");
        long payableId = insertPayable(today, customerId, 1_300);
        long historicalPaymentId = jdbc.queryForObject(
                "INSERT INTO purchase_payments(customer_id,payment_date,method,amount,status) "
                        + "VALUES (?,?,'CASH',1400,'ACTIVE') RETURNING id",
                Long.class, customerId, today);
        long historicalExpenseId = jdbc.queryForObject(
                "INSERT INTO cash_expenses(expense_date,category_name,amount,description) "
                        + "VALUES (?,'リンク履歴費用',1500,'cash fact 導入前') RETURNING id",
                Long.class, today);

        long orderPayoutId = eventId(mvc.perform(post(
                        "/cash-control/orders/{slipId}/cash-handover", orderId)
                        .header("Idempotency-Key", "link-order-" + UUID.randomUUID())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("operatorName", "stale-name")
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"slipVersion":0,"confirmationAmount":1100,
                                 "handoverState":"CASH_DELIVERED","pin":"1234"}
                                """))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());

        JsonNode paymentResponse = response(mvc.perform(post("/payables/payments")
                        .header("Idempotency-Key", "link-payable-" + UUID.randomUUID())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("operatorName", "stale-name")
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"customerId":%d,"paymentDate":"%s","method":"CASH",
                                 "amount":1300,"allocations":[{"payableId":%d,"amount":1300}],
                                 "cashHandover":{"confirmationAmount":1300,
                                 "handoverState":"CASH_DELIVERED","pin":"1234"}}
                                """.formatted(customerId, today, payableId)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long paymentId = paymentResponse.path("id").asLong();
        long paymentPayoutId = paymentResponse.path("cashPayoutEventId").asLong();

        JsonNode expenseResponse = response(mvc.perform(post("/cash/expenses")
                        .header("Idempotency-Key", "link-expense-" + UUID.randomUUID())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("operatorName", "stale-name")
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"date":"%s","categoryName":"リンク実在費用","amount":1600,
                                 "description":"現場支払","pin":"1234"}
                                """.formatted(today)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
        long expenseId = expenseResponse.path("id").asLong();
        long expensePayoutId = expenseResponse.path("cashPayoutEventId").asLong();

        assertPayoutOnly(findSlip(today, orderId), orderPayoutId);
        assertPayoutOnly(findPayment(today, paymentId), paymentPayoutId);
        assertPayoutOnly(findExpense(today, expenseId), expensePayoutId);
        assertHistoricalAbsence(findSlip(today, historicalOrderId));
        assertHistoricalAbsence(findPayment(today, historicalPaymentId));
        assertHistoricalAbsence(findExpense(today, historicalExpenseId));

        long orderReturnId = returnPayout(actorId, orderPayoutId, 1_100, "link-return-order");
        long paymentReturnId = returnPayout(actorId, paymentPayoutId, 1_300, "link-return-payment");
        long expenseReturnId = returnPayout(actorId, expensePayoutId, 1_600, "link-return-expense");

        assertReturned(findSlip(today, orderId), orderPayoutId, orderReturnId);
        assertReturned(findPayment(today, paymentId), paymentPayoutId, paymentReturnId);
        assertReturned(findExpense(today, expenseId), expensePayoutId, expenseReturnId);
        assertHistoricalAbsence(findSlip(today, historicalOrderId));
        assertHistoricalAbsence(findPayment(today, historicalPaymentId));
        assertHistoricalAbsence(findExpense(today, historicalExpenseId));
    }

    @Test
    void projectionQueryCountIsConstantForOneAndOneHundredRealBusinessRows() {
        LocalDate today = FixedBusinessDayClock.TODAY;
        long customerId = jdbc.queryForObject(
                "INSERT INTO customers(name) VALUES ('リンク一括客') RETURNING id", Long.class);
        for (int index = 0; index < 100; index++) {
            insertCashOrder(today, 751000 + index, 100 + index, "リンク一括注文客");
            jdbc.update("INSERT INTO purchase_payments(customer_id,payment_date,method,amount,status) "
                    + "VALUES (?,?,'CASH',?,'ACTIVE')", customerId, today, 200 + index);
            jdbc.update("INSERT INTO cash_expenses(expense_date,category_name,amount,description) "
                    + "VALUES (?,'リンク一括費用',?,'query count')", today, 300 + index);
        }
        List<SlipDTO> slips = slipService.search(null, null, today.atStartOfDay(),
                today.plusDays(1).atStartOfDay());
        List<PayablePaymentDTO> payments = payableService.listPayments(customerId, today, today);
        List<CashExpense> expenses = cashManagementService.getExpenses(today);
        assertThat(slips).hasSize(100);
        assertThat(payments).hasSize(100);
        assertThat(expenses).hasSize(100);

        CountingDataSource counting = new CountingDataSource(dataSource);
        CashBusinessLinkProjector projector = new CashBusinessLinkProjector(new JdbcTemplate(counting));
        projector.projectSlips(null);
        projector.projectPayments(List.of());
        projector.projectExpenses(List.of());
        assertThat(counting.queryCount()).isZero();

        assertConstantOneQuery(counting, () -> projector.projectSlips(slips.subList(0, 1)));
        assertConstantOneQuery(counting, () -> projector.projectSlips(slips));
        assertConstantOneQuery(counting, () -> projector.projectPayments(payments.subList(0, 1)));
        assertConstantOneQuery(counting, () -> projector.projectPayments(payments));
        assertConstantOneQuery(counting, () -> projector.projectExpenses(expenses.subList(0, 1)));
        assertConstantOneQuery(counting, () -> projector.projectExpenses(expenses));
    }

    private void assertConstantOneQuery(CountingDataSource counting, Runnable projection) {
        counting.reset();
        projection.run();
        assertThat(counting.queryCount()).isOne();
    }

    private long returnPayout(long actorId, long payoutId, long amount, String key) throws Exception {
        return eventId(mvc.perform(post("/cash-control/events/{payoutEventId}/cash-return", payoutId)
                        .header("Idempotency-Key", key + "-" + UUID.randomUUID())
                        .requestAttr("operatorId", actorId)
                        .requestAttr("operatorName", "stale-name")
                        .requestAttr("role", "ADMIN")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"confirmationAmount":%d,"reason":"実物現金を回収","pin":"1234"}
                                """.formatted(amount)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString());
    }

    private long eventId(String json) throws Exception {
        return response(json).path("eventId").asLong();
    }

    private JsonNode response(String json) throws Exception {
        return objectMapper.readTree(json);
    }

    private SlipDTO findSlip(LocalDate date, long id) {
        return slipService.search(null, null, date.atStartOfDay(), date.plusDays(1).atStartOfDay())
                .stream().filter(row -> row.getId() == id).findFirst().orElseThrow();
    }

    private PayablePaymentDTO findPayment(LocalDate date, long id) {
        return payableService.listPayments(null, date, date).stream()
                .filter(row -> row.getId() == id).findFirst().orElseThrow();
    }

    private CashExpense findExpense(LocalDate date, long id) {
        return cashManagementService.getExpenses(date).stream()
                .filter(row -> row.getId() == id).findFirst().orElseThrow();
    }

    private void assertPayoutOnly(Object row, long payoutId) {
        JsonNode json = objectMapper.valueToTree(row);
        assertThat(payoutId).isPositive();
        assertThat(json.path("cashPayoutEventId").asLong()).isEqualTo(payoutId);
        assertThat(json.path("cashReturnEventId").isMissingNode()
                || json.path("cashReturnEventId").isNull()).isTrue();
        assertThat(json.path("cashFactImmutable").asBoolean()).isTrue();
    }

    private void assertReturned(Object row, long payoutId, long returnId) {
        JsonNode json = objectMapper.valueToTree(row);
        assertThat(returnId).isPositive();
        assertThat(json.path("cashPayoutEventId").asLong()).isEqualTo(payoutId);
        assertThat(json.path("cashReturnEventId").asLong()).isEqualTo(returnId);
        assertThat(json.path("cashFactImmutable").asBoolean()).isTrue();
    }

    private void assertHistoricalAbsence(Object row) {
        JsonNode json = objectMapper.valueToTree(row);
        assertThat(json.path("cashPayoutEventId").isMissingNode()
                || json.path("cashPayoutEventId").isNull()).isTrue();
        assertThat(json.path("cashReturnEventId").isMissingNode()
                || json.path("cashReturnEventId").isNull()).isTrue();
        assertThat(json.path("cashFactImmutable").asBoolean()).isFalse();
    }

    private long insertFundManager(String prefix) {
        String login = prefix + "-" + UUID.randomUUID().toString().substring(0, 8);
        long id = jdbc.queryForObject("INSERT INTO operators(name,login_code,role,active,pin_hash) "
                        + "VALUES ('リンク現金担当',?,'OPERATOR',TRUE,?) RETURNING id",
                Long.class, login, new BCryptPasswordEncoder().encode("1234"));
        jdbc.update("INSERT INTO operator_capabilities(login_code,capability,note) VALUES (?,?,?)",
                login, OperatorCapability.CASH_FUND_MANAGE, "Task4 business link evidence");
        return id;
    }

    private void openAccounts(LocalDate today, long custodianId) {
        jdbc.update("UPDATE cash_account_states SET current_custodian_operator_id=? "
                + "WHERE account_code IN ('PURCHASE_DRAWER','PETTY_CASH')", custodianId);
        jdbc.update("INSERT INTO cash_control_periods(account_code,period_start,period_end,cadence,state) "
                        + "VALUES ('PURCHASE_DRAWER',?,?,'DAILY','OPEN'),"
                        + "('PETTY_CASH',?,?,'DAILY','OPEN'),"
                        + "('SAFE_RESERVE',date_trunc('month',?::date)::date,"
                        + "(date_trunc('month',?::date)+interval '1 month - 1 day')::date,'MONTHLY','OPEN')",
                today, today, today, today, today, today);
    }

    private long insertCashOrder(LocalDate today, int slipNo, long amount, String customerName) {
        return jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_name,operator_name,"
                        + "total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (?,?::date + time '11:00',?,'リンク現金担当',1,?,0,"
                        + "'PURCHASE','PRINTED','CASH',0) RETURNING id",
                Long.class, slipNo, today, customerName, amount);
    }

    private long insertPayable(LocalDate today, long customerId, long amount) {
        long slipId = jdbc.queryForObject("INSERT INTO slips(slip_no,transaction_date,customer_id,customer_name,"
                        + "operator_name,total_net_weight,total_amount,tax_amount,slip_type,status,payment_method,version) "
                        + "VALUES (nextval('slip_no_seq'),?::date,?,'リンク実在客','担当',1,?,0,"
                        + "'PURCHASE','LEDGER_CONFIRMED','MONTHLY',0) RETURNING id",
                Long.class, today, customerId, amount);
        return jdbc.queryForObject("INSERT INTO purchase_payables(slip_id,customer_id,customer_name,"
                        + "due_date,amount,paid_amount,status) VALUES (?,?,'リンク実在客',?,?,0,'UNPAID') "
                        + "RETURNING id", Long.class, slipId, customerId, today, amount);
    }

    private static final class CountingDataSource implements DataSource {
        private final DataSource delegate;
        private final AtomicInteger queries = new AtomicInteger();

        private CountingDataSource(DataSource delegate) {
            this.delegate = delegate;
        }

        private int queryCount() { return queries.get(); }
        private void reset() { queries.set(0); }

        @Override
        public Connection getConnection() throws SQLException {
            return connectionProxy(delegate.getConnection());
        }

        @Override
        public Connection getConnection(String username, String password) throws SQLException {
            return connectionProxy(delegate.getConnection(username, password));
        }

        private Connection connectionProxy(Connection connection) {
            return (Connection) Proxy.newProxyInstance(Connection.class.getClassLoader(),
                    new Class<?>[]{Connection.class}, (proxy, method, args) -> {
                        try {
                            Object result = method.invoke(connection, args);
                            if (method.getName().equals("prepareStatement")
                                    && args != null && args.length > 0 && args[0] instanceof String sql
                                    && result instanceof PreparedStatement statement) {
                                return statementProxy(statement, sql);
                            }
                            return result;
                        } catch (InvocationTargetException error) {
                            throw error.getCause();
                        }
                    });
        }

        private PreparedStatement statementProxy(PreparedStatement statement, String sql) {
            return (PreparedStatement) Proxy.newProxyInstance(PreparedStatement.class.getClassLoader(),
                    new Class<?>[]{PreparedStatement.class}, (proxy, method, args) -> {
                        if ((method.getName().equals("executeQuery") || method.getName().equals("execute"))
                                && sql.contains("FROM cash_events payout")) {
                            queries.incrementAndGet();
                        }
                        try {
                            return method.invoke(statement, args);
                        } catch (InvocationTargetException error) {
                            throw error.getCause();
                        }
                    });
        }

        @Override public PrintWriter getLogWriter() throws SQLException { return delegate.getLogWriter(); }
        @Override public void setLogWriter(PrintWriter out) throws SQLException { delegate.setLogWriter(out); }
        @Override public void setLoginTimeout(int seconds) throws SQLException { delegate.setLoginTimeout(seconds); }
        @Override public int getLoginTimeout() throws SQLException { return delegate.getLoginTimeout(); }
        @Override public Logger getParentLogger() throws SQLFeatureNotSupportedException {
            return delegate.getParentLogger();
        }
        @Override public <T> T unwrap(Class<T> iface) throws SQLException { return delegate.unwrap(iface); }
        @Override public boolean isWrapperFor(Class<?> iface) throws SQLException {
            return delegate.isWrapperFor(iface);
        }
    }
}
