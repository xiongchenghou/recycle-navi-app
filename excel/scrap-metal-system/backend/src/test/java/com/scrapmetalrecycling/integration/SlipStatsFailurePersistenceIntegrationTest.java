package com.scrapmetalrecycling.integration;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.service.CounterSignatureService;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.NestedTransactionNotSupportedException;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import java.time.LocalDateTime;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.argThat;

/** Real PG errors, not thrown mapper mocks: HTTP success must name a committed slip. */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.enabled=false", "app.auth.jwt-secret=stats-savepoint-test-only-secret",
        "app.sync-health.vba-enabled=false", "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false", "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false", "app.id-document.ocr.enabled=false",
        "spring.datasource.hikari.maximum-pool-size=3", "spring.datasource.hikari.minimum-idle=3",
        "spring.datasource.hikari.connection-timeout=1000",
})
@AutoConfigureMockMvc
class SlipStatsFailurePersistenceIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("slip_stats_persistence").withUsername("test").withPassword("test");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry r) {
        r.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        r.add("spring.datasource.username", POSTGRES::getUsername);
        r.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired CustomerMapper customers;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager txManager;
    @Autowired SlipService slips;
    @Autowired CounterSignatureService signatures;

    @AfterEach
    void removeBreakers() {
        jdbc.execute("DROP TRIGGER IF EXISTS zz_stats_deadlock ON customers");
        jdbc.execute("DROP FUNCTION IF EXISTS zz_stats_deadlock()");
        jdbc.execute("ALTER TABLE customers DROP CONSTRAINT IF EXISTS zz_stats_breaker");
        jdbc.execute("ALTER TABLE slips DROP CONSTRAINT IF EXISTS zz_core_breaker");
    }

    private Customer customer() {
        Customer c = new Customer();
        c.setName("架空統計テスト" + UUID.randomUUID()); c.setPlateNo("8173");
        customers.insert(c);
        return c;
    }

    private CreateSlipRequest request(Customer c) {
        var item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("鉄くず"); item.setGrossWeight(new BigDecimal("10"));
        item.setUnitPrice(new BigDecimal("30"));
        var req = new CreateSlipRequest();
        req.setCustomerId(c.getId()); req.setCustomerName(c.getName()); req.setPlateNo(c.getPlateNo());
        req.setOperatorName("架空操作員"); req.setSlipType("PURCHASE"); req.setPaymentMethod("CASH");
        req.setSkipNotification(true); req.setItems(List.of(item));
        return req;
    }

    private long createOverHttp(CreateSlipRequest req) throws Exception {
        var response = mvc.perform(post("/slips").contentType("application/json")
                .content(json.writeValueAsBytes(req))).andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(201);
        return json.readTree(response.getContentAsString()).get("id").asLong();
    }

    private void committed(long id, String action) {
        // Each read is outside the saving transaction, after the HTTP/service proxy returned.
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id=?", Integer.class, id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items WHERE slip_id=?", Integer.class, id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action=?",
                Integer.class, id, action)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_legal_ledger WHERE slip_id=?", Integer.class, id)).isEqualTo(1);
    }

    @Test
    void successfulCreateReallyCommitsAndAddsStats() throws Exception {
        Customer c = customer(); long id = createOverHttp(request(c));
        committed(id, "CREATE");
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, c.getId())).isEqualTo(1);
    }

    @Test
    void statsSavepointNeedsOnlyTheOneRemainingConnection() throws Exception {
        Customer c = customer();
        // Hold 2 of the 3 connections. REQUIRES_NEW would request a fourth and time out.
        try (var one = jdbc.getDataSource().getConnection(); var two = jdbc.getDataSource().getConnection()) {
            assertThat(one.isClosed()).isFalse(); assertThat(two.isClosed()).isFalse();
            long id = createOverHttp(request(c)); committed(id, "CREATE");
            assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, c.getId())).isEqualTo(1);
            System.out.println("stats persistence runtime: PG=" + jdbc.queryForObject("SHOW server_version", String.class)
                    + ", JDBC=" + one.getMetaData().getDriverVersion());
        }
    }

    @Test
    void failedCoreSaveIsNot201AndLeavesNoCounterLinks() throws Exception {
        Customer c = customer(); UUID session = signedSession(); var req = request(c);
        String key = UUID.randomUUID().toString(); req.setClientRequestKey(key); req.setCounterSessionId(session);
        jdbc.execute("ALTER TABLE slips ADD CONSTRAINT zz_core_breaker CHECK (customer_id <> " + c.getId() + ") NOT VALID");
        Integer auditBefore = jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class);
        var response = mvc.perform(post("/slips").contentType("application/json")
                .content(json.writeValueAsBytes(req))).andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isBetween(400, 599);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE client_request_key=?", Integer.class, key)).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log", Integer.class)).isEqualTo(auditBefore);
        unbound(session);
    }

    @Test
    void unavailableSavepointCannotPretendToHaveSaved() throws Exception {
        Customer c = customer(); var req = request(c); req.setClientRequestKey(UUID.randomUUID().toString());
        SlipService target = AopTestUtils.getUltimateTargetObject(slips);
        var unavailable = mock(PlatformTransactionManager.class);
        when(unavailable.getTransaction(argThat(def -> def != null && def.getPropagationBehavior() == TransactionDefinition.PROPAGATION_NESTED)))
                .thenThrow(new NestedTransactionNotSupportedException("test savepoints unavailable"));
        Object original = ReflectionTestUtils.getField(target, "transactionManager");
        try {
            ReflectionTestUtils.setField(target, "transactionManager", unavailable);
            var response = mvc.perform(post("/slips").contentType("application/json")
                    .content(json.writeValueAsBytes(req))).andReturn().getResponse();
            assertThat(response.getStatus()).as(response.getContentAsString()).isBetween(400, 599);
            assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE client_request_key=?", Integer.class, req.getClientRequestKey())).isZero();
        } finally { ReflectionTestUtils.setField(target, "transactionManager", original); }
    }

    @Test
    void unavailableSavepointCannotBecomePartialSuccessInBatchCorrection() throws Exception {
        long id = slips.create(request(customer())).getId();
        SlipService target = AopTestUtils.getUltimateTargetObject(slips);
        var unavailable = mock(PlatformTransactionManager.class);
        when(unavailable.getTransaction(argThat(def -> def != null && def.getPropagationBehavior() == TransactionDefinition.PROPAGATION_NESTED)))
                .thenThrow(new NestedTransactionNotSupportedException("test savepoints unavailable"));
        Object original = ReflectionTestUtils.getField(target, "transactionManager");
        try {
            ReflectionTestUtils.setField(target, "transactionManager", unavailable);
            assertThatThrownBy(() -> slips.correctSlipTypeBatch(List.of(id), "SALE", "架空操作員"))
                    .isInstanceOf(NestedTransactionNotSupportedException.class);
        } finally { ReflectionTestUtils.setField(target, "transactionManager", original); }
        assertThat(slips.getById(id).getSlipType()).isEqualTo("PURCHASE");
    }

    @Test
    void rejectedStatsSqlCannotTurn201IntoAnUncommittedSlip() throws Exception {
        Customer c = customer();
        jdbc.execute("ALTER TABLE customers ADD CONSTRAINT zz_stats_breaker CHECK (id <> " + c.getId()
                + " OR total_transactions = 0) NOT VALID");
        long id = createOverHttp(request(c));
        committed(id, "CREATE");
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, c.getId())).isZero();
    }

    @Test
    void vbaStatsFailureCannotLoseTheSyncedSlip() {
        Customer c = customer(); var req = request(c); req.setSlipNo(910001);
        jdbc.execute("ALTER TABLE customers ADD CONSTRAINT zz_stats_breaker CHECK (id <> " + c.getId()
                + " OR total_transactions = 0) NOT VALID");
        long id = slips.createFromVba(req).getId();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slips WHERE id=?", Integer.class, id)).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_items WHERE slip_id=?", Integer.class, id)).isEqualTo(1);
        assertThat(slips.getById(id).getSlipNo()).isEqualTo(910001);
    }

    @Test
    void failedSecondHalfOfStatsCompensationRollsBackBothHalvesOnly() {
        Customer a = customer(), b = customer();
        var saved = slips.create(request(a));
        jdbc.execute("ALTER TABLE customers ADD CONSTRAINT zz_stats_breaker CHECK (id <> " + b.getId()
                + " OR total_transactions = 0) NOT VALID");
        var changed = request(b); changed.setVersion(saved.getVersion());
        var result = slips.update(saved.getId(), changed);
        assertThat(result.getCustomerId()).isEqualTo(b.getId());
        assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id=?", Long.class, saved.getId())).isEqualTo(b.getId());
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, a.getId())).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class, b.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='UPDATE'",
                Integer.class, saved.getId())).isEqualTo(1);
    }

    @Test
    void statsFailureCannotUndoRestore() {
        Customer c = customer(); long id = slips.create(request(c)).getId();
        jdbc.update("UPDATE slips SET status='VOID', previous_status='SAVED' WHERE id=?", id);
        jdbc.execute("ALTER TABLE customers ADD CONSTRAINT zz_stats_breaker CHECK (id <> " + c.getId()
                + " OR total_transactions = 1) NOT VALID");
        assertThat(slips.restore(id).getStatus()).isEqualTo("SAVED");
        assertThat(slips.getById(id).getStatus()).isEqualTo("SAVED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='RESTORE'",
                Integer.class, id)).isEqualTo(1);
    }

    @Test
    void statsFailureCannotUndoBatchVoidOrItsAudit() {
        Customer c = customer(); long id = slips.create(request(c)).getId();
        jdbc.execute("ALTER TABLE customers ADD CONSTRAINT zz_stats_breaker CHECK (id <> " + c.getId()
                + " OR total_transactions = 1) NOT VALID");
        assertThat(slips.batchVoid(List.of(id), "架空操作員", "試験")).isEqualTo(1);
        assertThat(slips.getById(id).getStatus()).isEqualTo("VOID");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id=? AND action='VOID'",
                Integer.class, id)).isEqualTo(1);
    }

    private UUID signedSession() {
        var now = LocalDateTime.now(); var device = UUID.randomUUID(); var session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id,device_name,code_salt,code_hash,code_lookup,issued_at,issued_by) "
                + "VALUES (?,'架空端末',?,?,?,?,'架空操作員')", device, "0".repeat(32), "0".repeat(64),
                device.toString().replace("-", "") + "0".repeat(32), now);
        jdbc.update("INSERT INTO counter_sessions (id,device_id,operator_id,operator_name,step,status,collected_at,"
                + "signed_at,submitted_json,submitted_at,created_at,updated_at,expires_at) "
                + "VALUES (?,?,1,'架空操作員','DONE','COMPLETED',?,?,'{}',?,?,?,?)", session, device, now, now, now, now, now, now.plusHours(1));
        jdbc.update("INSERT INTO counter_signatures (id,session_id,stroke_json,image_png,image_width,image_height,"
                + "point_count,stroke_count,duration_ms,has_pressure,input_kind,captured_at,created_at) "
                + "VALUES (?,?,'[]',decode('00','hex'),1,1,1,1,1,false,'TOUCH',?,?)", UUID.randomUUID(), session, now, now);
        return session;
    }

    private void unbound(UUID session) {
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id=?", Long.class, session)).isNull();
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_signatures WHERE session_id=?", Long.class, session)).isNull();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=?", Integer.class, session)).isZero();
    }

    @Test
    void nonexistentSlipAttachReturns404WithoutCreatingAnyLinks() throws Exception {
        UUID session = signedSession();
        var response = mvc.perform(post("/counter/sessions/" + session + "/attach-slip")
                .contentType("application/json").content("{\"slipId\":9223372036854775807}"))
                .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(404);
        unbound(session);
    }

    @Test
    void directSignatureAttachAlsoRejectsMissingSlip() {
        UUID session = signedSession();
        assertThatThrownBy(() -> signatures.attachToSlip(session, Long.MAX_VALUE)).isInstanceOf(ResourceNotFoundException.class);
        unbound(session);
    }

    @Test
    void realSlipWithNullCustomerStillAcceptsItsSignature() throws Exception {
        long id = slips.create(request(customer())).getId();
        jdbc.update("UPDATE slips SET customer_id=NULL WHERE id=?", id);
        UUID session = signedSession();
        var response = mvc.perform(post("/counter/sessions/" + session + "/attach-slip")
                .contentType("application/json").content("{\"slipId\":" + id + "}"))
                .andReturn().getResponse();
        assertThat(response.getStatus()).as(response.getContentAsString()).isEqualTo(200);
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_signatures WHERE session_id=?", Long.class, session)).isEqualTo(id);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM counter_session_slips WHERE session_id=? AND slip_id=?",
                Integer.class, session, id)).isEqualTo(1);
    }

    @Test
    void realTwoWriterDeadlockAtStatsStillCommitsTheHttpOrder() throws Exception {
        Customer c = customer();
        // Writer A holds the customer tuple during its real stats UPDATE, then waits for B's
        // advisory lock. B holds that advisory lock and UPDATEs the same tuple: an actual PG
        // wait cycle. Only A's deadlock detector is fast, so the optional stats is the victim.
        jdbc.execute("CREATE FUNCTION zz_stats_deadlock() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN "
                + "IF NEW.id = " + c.getId() + " AND NEW.total_transactions > OLD.total_transactions THEN "
                + "PERFORM set_config('deadlock_timeout','100ms',true); "
                + "PERFORM pg_advisory_xact_lock(71001,2); END IF; RETURN NEW; END $$");
        jdbc.execute("CREATE TRIGGER zz_stats_deadlock BEFORE UPDATE ON customers "
                + "FOR EACH ROW EXECUTE FUNCTION zz_stats_deadlock()");
        var logger = (Logger) LoggerFactory.getLogger(SlipService.class);
        var logs = new ListAppender<ILoggingEvent>(); logs.start(); logger.addAppender(logs);
        var executor = Executors.newFixedThreadPool(2);
        var held = new CountDownLatch(1); var contend = new CountDownLatch(1);
        try {
            var peer = executor.submit(() -> new TransactionTemplate(txManager).executeWithoutResult(tx -> {
                jdbc.execute("SET LOCAL deadlock_timeout='10s'");
                jdbc.queryForObject("SELECT pg_advisory_xact_lock(71001,2)", Object.class);
                held.countDown();
                try {
                    if (!contend.await(15, TimeUnit.SECONDS)) throw new IllegalStateException("stats never reached its lock");
                } catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IllegalStateException(e); }
                jdbc.update("UPDATE customers SET name=name WHERE id=?", c.getId());
            }));
            assertThat(held.await(5, TimeUnit.SECONDS)).isTrue();
            var save = executor.submit(() -> createOverHttp(request(c)));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            boolean statsWaiting = false;
            while (System.nanoTime() < deadline && !statsWaiting) {
                statsWaiting = Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM pg_locks "
                        + "WHERE locktype='advisory' AND classid=71001 AND objid=2 AND NOT granted)", Boolean.class));
                if (!statsWaiting) Thread.sleep(20);
            }
            assertThat(statsWaiting).as("positive denominator: writer A reached the stats SQL lock").isTrue();
            contend.countDown();
            long id = save.get(15, TimeUnit.SECONDS); peer.get(15, TimeUnit.SECONDS);
            assertThat(logs.list).anySatisfy(event -> assertThat(event.getFormattedMessage()).contains("deadlock detected"));
            committed(id, "CREATE");
        } finally {
            contend.countDown(); executor.shutdownNow();
            assertThat(executor.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
            logger.detachAppender(logs); logs.stop();
        }
    }
}
