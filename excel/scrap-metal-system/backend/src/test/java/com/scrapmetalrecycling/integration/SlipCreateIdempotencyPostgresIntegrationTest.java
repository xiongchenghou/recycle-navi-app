package com.scrapmetalrecycling.integration;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.sql.Connection;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

/** Actual HTTP controller + real PG transactions: a unique constraint alone is not a successful retry. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
    "app.auth.enabled=false", "app.auth.jwt-secret=idempotency-test-only-secret-never-production",
    "app.sync-health.vba-enabled=false", "app.public-price.scheduler.enabled=false",
    "app.product-feed.scheduler.enabled=false", "app.excel-emergency.scheduler.enabled=false",
    "app.id-document.scan-jobs.sweep.enabled=false", "app.id-document.ocr.enabled=false",
    "spring.datasource.hikari.maximum-pool-size=8", "spring.datasource.hikari.minimum-idle=3",
    "spring.datasource.hikari.connection-init-sql=SET application_name = 'slip_idempotency_guard'"
})
@AutoConfigureMockMvc
class SlipCreateIdempotencyPostgresIntegrationTest {
    @Container static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
        .withDatabaseName("slip_idempotency_guard").withUsername("test").withPassword("test");
    @DynamicPropertySource static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
    }
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate jdbc;

    private long customer() {
        return jdbc.queryForObject("INSERT INTO customers(name,plate_no) VALUES (?, '1847') RETURNING id",
            Long.class, "合成冪等" + UUID.randomUUID());
    }
    private CreateSlipRequest request(long customer, String key) {
        return CreateSlipRequest.builder().customerId(customer).customerName("合成冪等")
            .plateNo("1847").operatorName("合成操作員").slipType("PURCHASE")
            .paymentMethod("CASH").taxRate(BigDecimal.ZERO).skipNotification(true)
            .clientRequestKey(key).items(List.of(CreateSlipRequest.CreateSlipItemRequest.builder()
                .productName("合成鉄").grossWeight(BigDecimal.TEN).unitPrice(new BigDecimal("30")).build())).build();
    }
    private byte[] create(CreateSlipRequest request) throws Exception {
        var response = mvc.perform(post("/slips").contentType("application/json")
            .content(json.writeValueAsBytes(request))).andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(201);
        return response.getContentAsByteArray();
    }
    private void expectLockWait(org.awaitility.core.ThrowingRunnable assertion) {
        try { await().atMost(Duration.ofSeconds(10)).untilAsserted(assertion); }
        catch (org.awaitility.core.ConditionTimeoutException e) { throw new AssertionError("Expected transaction lock did not appear", e); }
    }
    private byte[] httpResult(java.util.concurrent.Future<byte[]> response) throws Exception {
        try { return response.get(10, TimeUnit.SECONDS); }
        catch (java.util.concurrent.ExecutionException e) { throw new AssertionError("Concurrent HTTP creation did not succeed", e.getCause()); }
    }
    @Test void simultaneousSameKeyReturnsOneCompleteCommittedSlip() throws Exception {
        long customer = customer(); String key = UUID.randomUUID().toString();
        try (var pool = Executors.newFixedThreadPool(2); Connection blocker = jdbc.getDataSource().getConnection()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.prepareStatement("SELECT id FROM customers WHERE id=? FOR UPDATE")) {
                statement.setLong(1, customer); statement.execute();
            }
            var first = pool.submit(() -> create(request(customer, key)));
            var second = pool.submit(() -> create(request(customer, key)));
            // Holding the customer row forces both original pre-lock lookups to finish before either INSERT.
            // The fixed version instead has one customer waiter and one request-key waiter.
            expectLockWait(() -> assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_stat_activity WHERE application_name='slip_idempotency_guard' "
                + "AND wait_event_type='Lock'", Integer.class)).isEqualTo(2));
            blocker.rollback();
            var a = json.readTree(httpResult(first));
            var b = json.readTree(httpResult(second));
            assertThat(b.get("id")).isEqualTo(a.get("id"));
            assertThat(b.get("slipNo")).isEqualTo(a.get("slipNo"));
            assertThat(b.get("items").equals((left, right) -> left.isNumber() && right.isNumber()
                ? left.decimalValue().compareTo(right.decimalValue()) : left.equals(right) ? 0 : 1,
                a.get("items"))).as("Complete saved lines, comparing numeric value rather than JSON scale").isTrue();
            assertThat(b.get("totalAmount")).isEqualTo(a.get("totalAmount"));
            long id = a.get("id").asLong();
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE client_request_key=?", Integer.class, key)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items WHERE slip_id=?", Integer.class, id)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='CREATE'", Integer.class, id)).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, customer)).isEqualTo(1);
        }
    }
    @Test void anUnrelatedKeyFinishesWhileOneKeyIsLocked() throws Exception {
        String lockedKey = UUID.randomUUID().toString(); long a = customer(), b = customer();
        try (var pool = Executors.newSingleThreadExecutor(); Connection blocker = jdbc.getDataSource().getConnection()) {
            blocker.setAutoCommit(false);
            try (var statement = blocker.prepareStatement("SELECT pg_advisory_xact_lock(hashtextextended(?, 431))")) {
                statement.setString(1, lockedKey); statement.execute();
            }
            var waiting = pool.submit(() -> create(request(a, lockedKey)));
            expectLockWait(() -> assertThat(jdbc.queryForObject(
                "SELECT count(*) FROM pg_stat_activity WHERE application_name='slip_idempotency_guard' "
                + "AND wait_event='advisory'", Integer.class)).isEqualTo(1));
            var unrelated = json.readTree(create(request(b, UUID.randomUUID().toString())));
            assertThat(unrelated.get("items").size()).isEqualTo(1);
            assertThat(waiting.isDone()).isFalse();
            blocker.rollback();
            assertThat(json.readTree(httpResult(waiting)).get("id")).isNotEqualTo(unrelated.get("id"));
        }
    }
    @Test void keyedCreateUsesOnlyTheOneRemainingPoolConnection() throws Exception {
        long customer = customer(); var held = new java.util.ArrayList<Connection>();
        try {
            for (int i = 0; i < 7; i++) held.add(jdbc.getDataSource().getConnection());
            var saved = json.readTree(create(request(customer, UUID.randomUUID().toString())));
            assertThat(saved.get("items").size()).isEqualTo(1);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id=?", Integer.class,
                saved.get("id").asLong())).isEqualTo(1);
        } finally {
            for (var connection : held) connection.close();
        }
    }
    @Test void aFailedSaveRollsBackAndReleasesItsKey() throws Exception {
        long customer = customer(); String key = UUID.randomUUID().toString();
        // Fail a real SQL statement after the slip INSERT, not a validation before any writes.
        jdbc.execute("ALTER TABLE slip_items ADD CONSTRAINT zz_key_item_breaker "
            + "CHECK (product_name <> '合成鉄') NOT VALID");
        try {
            var response = mvc.perform(post("/slips").contentType("application/json")
                .content(json.writeValueAsBytes(request(customer, key)))).andReturn().getResponse();
            assertThat(response.getStatus()).isEqualTo(500);
        } finally { jdbc.execute("ALTER TABLE slip_items DROP CONSTRAINT zz_key_item_breaker"); }
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE client_request_key=?", Integer.class, key)).isZero();
        var saved = json.readTree(create(request(customer, key)));
        assertThat(saved.get("paymentMethod").asText()).isEqualTo("CASH");
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, customer)).isEqualTo(1);
    }
}
