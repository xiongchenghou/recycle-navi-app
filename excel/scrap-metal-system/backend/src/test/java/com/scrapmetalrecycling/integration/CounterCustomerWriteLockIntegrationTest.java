package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.CustomerDeclaredFillRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.service.CounterSessionService;
import com.scrapmetalrecycling.service.CounterIdAutoTranscribeService;
import com.scrapmetalrecycling.service.CustomerService;
import com.scrapmetalrecycling.service.SlipService;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 申告書き戻しと保存／挂接の実行順が交差しても、実 PG の顧客・受付行錠が循環しないこと。 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=counter-customer-lock-test-only-secret",
        "app.sync-health.vba-enabled=false",
        "app.public-price.scheduler.enabled=false",
        "app.product-feed.scheduler.enabled=false",
        "app.excel-emergency.scheduler.enabled=false",
        "app.id-document.scan-jobs.sweep.enabled=false",
        "app.id-document.ocr.enabled=false",
        "spring.datasource.hikari.maximum-pool-size=6"
})
class CounterCustomerWriteLockIntegrationTest {
    @Container
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgresContainer.migrated("postgres:15-alpine")
            .withDatabaseName("counter_customer_lock").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
    }

    @Autowired SlipService slips;
    @Autowired CounterSessionService sessions;
    @Autowired CounterIdAutoTranscribeService transcribe;
    @Autowired CustomerService customers;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactions;
    private static final AtomicInteger PLATE = new AtomicInteger(8500);

    private Customer customer() {
        Customer customer = new Customer();
        customer.setName("架空 錠順試験" + PLATE.incrementAndGet());
        customer.setPlateNo(String.valueOf(PLATE.get()));
        customerMapper.insert(customer);
        return customer;
    }

    private UUID session(Customer customer, boolean testMode) {
        LocalDateTime now = LocalDateTime.now();
        UUID device = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_devices (id,device_name,code_salt,code_hash,code_lookup,issued_at,issued_by) "
                        + "VALUES (?,'架空錠順 iPad',?,?,?,?,'架空')", device, "0".repeat(32), "0".repeat(64),
                device.toString().replace("-", "") + "0".repeat(32), now);
        UUID session = UUID.randomUUID();
        jdbc.update("INSERT INTO counter_sessions (id,device_id,operator_id,operator_name,customer_id,step,status,"
                        + "submitted_json,submitted_at,collected_at,identity_resolution,created_at,updated_at,expires_at,test_mode) "
                        + "VALUES (?,?,1,'架空錠順',?,'DETAILS','COMPLETED','{}',?,?,?, ?,?,?,?)", session, device,
                customer.getId(), now, now, "{\"outcome\":\"ONE\",\"customerId\":" + customer.getId() + "}",
                now, now, now.plusHours(1), testMode);
        return session;
    }

    private CreateSlipRequest request(Customer customer, UUID session) {
        var item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("上銅");
        item.setGrossWeight(new BigDecimal("1"));
        item.setUnitPrice(new BigDecimal("100"));
        var request = new CreateSlipRequest();
        request.setCustomerId(customer.getId());
        request.setCustomerName(customer.getName());
        request.setPlateNo(customer.getPlateNo());
        request.setOperatorName("架空錠順");
        request.setSlipType("PURCHASE");
        request.setPaymentMethod("CASH");
        request.setItems(List.of(item));
        request.setCounterSessionId(session);
        request.setSkipNotification(true);
        return request;
    }

    /** 実サービスが受付を先に押さえる旧実装なら、ここで確実に循環待ちになる。 */
    private <T> T raceWithDeclaredFill(Customer customer, UUID session, Supplier<T> operation) throws Exception {
        CountDownLatch customerHeld = new CountDownLatch(1);
        CountDownLatch finishFill = new CountDownLatch(1);
        AtomicInteger operationPid = new AtomicInteger();
        var threads = Executors.newFixedThreadPool(2);
        try {
            var fill = threads.submit(() -> new TransactionTemplate(transactions).execute(status -> {
                jdbc.queryForList("SELECT id FROM customers WHERE id=? FOR UPDATE", customer.getId());
                customerHeld.countDown();
                await(finishFill);
                CustomerDeclaredFillRequest declared = new CustomerDeclaredFillRequest();
                declared.setPhone("09000000000");
                declared.setCounterSessionId(session);
                return customers.fillDeclaredFields(customer.getId(), declared, "架空錠順");
            }));
            assertThat(customerHeld.await(5, TimeUnit.SECONDS)).isTrue();
            var save = threads.submit(() -> new TransactionTemplate(transactions).execute(status -> {
                operationPid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                return operation.get();
            }));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            boolean waiting = false;
            while (System.nanoTime() < deadline && !save.isDone()) {
                if (operationPid.get() != 0) {
                    waiting = Boolean.TRUE.equals(jdbc.queryForObject(
                            "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid=? AND wait_event_type='Lock')",
                            Boolean.class, operationPid.get()));
                    if (waiting) break;
                }
                Thread.sleep(10);
            }
            if (!waiting && save.isDone()) save.get(1, TimeUnit.SECONDS);
            assertThat(waiting).as("保存側が実際に行錠を待ったこと（単なる逐次試験ではない）").isTrue();
            finishFill.countDown();
            assertThat(fill.get(15, TimeUnit.SECONDS).getFilled()).contains("phone");
            T result = save.get(15, TimeUnit.SECONDS);
            assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, customer.getId()))
                    .isEqualTo("09000000000");
            return result;
        } finally {
            finishFill.countDown();
            threads.shutdownNow();
            assertThat(threads.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
        }
    }

    private static void await(CountDownLatch signal) {
        try {
            if (!signal.await(15, TimeUnit.SECONDS)) throw new IllegalStateException("試験同期が完了しません");
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(error);
        }
    }

    @Test void createAndDeclaredFillBothComplete() throws Exception {
        Customer customer = customer();
        UUID session = session(customer, false);
        SlipDTO saved = raceWithDeclaredFill(customer, session, () -> slips.create(request(customer, session)));
        assertThat(saved.getCustomerId()).isEqualTo(customer.getId());
        assertThat(jdbc.queryForObject("SELECT total_transactions FROM customers WHERE id=?", Integer.class,
                customer.getId())).isEqualTo(1);
    }

    @Test void updateAndDeclaredFillBothComplete() throws Exception {
        Customer customer = customer();
        UUID session = session(customer, false);
        SlipDTO saved = slips.create(request(customer, session));
        CreateSlipRequest change = request(customer, session);
        change.setVersion(saved.getVersion());
        assertThat(raceWithDeclaredFill(customer, session, () -> slips.update(saved.getId(), change)).getId())
                .isEqualTo(saved.getId());
    }

    @Test void attachTestSlipAndDeclaredFillBothComplete() throws Exception {
        Customer customer = customer();
        UUID session = session(customer, true);
        jdbc.update("UPDATE customers SET created_at=(SELECT created_at FROM counter_sessions WHERE id=?)+INTERVAL '1 second' WHERE id=?",
                session, customer.getId());
        SlipDTO saved = slips.create(request(customer, session));
        raceWithDeclaredFill(customer, session, () -> {
            sessions.attachSlip(session, saved.getId());
            return true;
        });
        assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id=?", Long.class, session))
                .isEqualTo(saved.getId());
    }

    @Test void backendDeclaredContactAndFrontendFillBothComplete() throws Exception {
        Customer customer = customer();
        UUID session = session(customer, false);
        SlipDTO saved = slips.create(request(customer, session));
        jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?",
                "{\"declared\":{\"phone\":\"09000000000\"}}", session);
        assertThat(raceWithDeclaredFill(customer, session,
                () -> transcribe.fillDeclaredContact(session, saved.getId(), null))).isNotNull();
    }

    @Test void corporateCollectAndDeclaredFillBothComplete() throws Exception {
        Customer company = customer();
        jdbc.update("UPDATE customers SET customer_kind='CORPORATE' WHERE id=?", company.getId());
        UUID session = session(company, false);
        String display = "{\"pcCustomerId\":" + company.getId() + ",\"partySelection\":{\"kind\":\"CORPORATE\","
                + "\"companyId\":" + company.getId() + ",\"confirmed\":true,\"person\":{\"name\":\"架空 担当者\","
                + "\"address\":\"架空住所\",\"phone\":\"09000000001\"}}}";
        Long intake = jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no,side,mime,byte_size,sha256,"
                        + "image_bytes,source,ocr_status,ocr_json,created_at) VALUES (?,'FRONT','image/jpeg',3,?, ?,"
                        + "'COUNTER','DONE',?,?) RETURNING id", Long.class, company.getPlateNo(), UUID.randomUUID().toString(),
                new byte[]{1, 2, 3}, "{\"name\":\"架空 担当者\",\"birthDate\":\"1990-01-01\"}", LocalDateTime.now());
        jdbc.update("UPDATE counter_sessions SET display_json=?,intake_id=?,identity_resolution=NULL,collected_at=NULL WHERE id=?",
                display, intake, session);
        assertThat(raceWithDeclaredFill(company, session, () -> sessions.collect(session)).customerId()).isEqualTo(company.getId());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM customer_contacts WHERE customer_id=?", Integer.class,
                company.getId())).isEqualTo(1);
    }

    /** 主档錠待ちの間に伝票を別客へ変更。後続は第三の顧客錠を足さず、再読込を求める。 */
    private void refusesChangedCustomer(String action) throws Exception {
        Customer original = customer();
        Customer replacement = customer();
        UUID session = session(original, false);
        SlipDTO saved = slips.create(request(original, session));
        jdbc.update("UPDATE counter_sessions SET submitted_json=? WHERE id=?",
                "{\"declared\":{\"phone\":\"09000000000\"}}", session);
        CountDownLatch held = new CountDownLatch(1);
        CountDownLatch change = new CountDownLatch(1);
        AtomicInteger waitingPid = new AtomicInteger();
        var threads = Executors.newFixedThreadPool(2);
        try {
            var owner = threads.submit(() -> new TransactionTemplate(transactions).executeWithoutResult(status -> {
                jdbc.queryForList("SELECT id FROM customers WHERE id=? FOR UPDATE", original.getId());
                held.countDown();
                await(change);
                if ("collect".equals(action))
                    jdbc.update("UPDATE counter_sessions SET customer_id=? WHERE id=?", replacement.getId(), session);
                else jdbc.update("UPDATE slips SET customer_id=? WHERE id=?", replacement.getId(), saved.getId());
            }));
            assertThat(held.await(5, TimeUnit.SECONDS)).isTrue();
            var stale = threads.submit(() -> new TransactionTemplate(transactions).execute(status -> {
                waitingPid.set(jdbc.queryForObject("SELECT pg_backend_pid()", Integer.class));
                if ("update".equals(action)) {
                    var update = request(original, session);
                    update.setVersion(saved.getVersion());
                    return slips.update(saved.getId(), update);
                }
                if ("attach".equals(action)) {
                    sessions.attachSlip(session, saved.getId());
                    return true;
                }
                if ("collect".equals(action)) return sessions.collect(session);
                return transcribe.fillDeclaredContact(session, saved.getId(), null);
            }));
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(10);
            boolean waiting = false;
            while (System.nanoTime() < deadline && !stale.isDone()) {
                waiting = waitingPid.get() != 0 && Boolean.TRUE.equals(jdbc.queryForObject(
                        "SELECT EXISTS (SELECT 1 FROM pg_stat_activity WHERE pid=? AND wait_event_type='Lock')",
                        Boolean.class, waitingPid.get()));
                if (waiting) break;
                Thread.sleep(10);
            }
            assertThat(waiting).isTrue();
            change.countDown();
            owner.get(15, TimeUnit.SECONDS);
            assertThatThrownBy(() -> stale.get(15, TimeUnit.SECONDS)).isInstanceOf(ExecutionException.class)
                    .hasCauseInstanceOf(SlipConflictException.class);
            assertThat(jdbc.queryForObject("SELECT customer_id FROM slips WHERE id=?", Long.class, saved.getId()))
                    .isEqualTo("collect".equals(action) ? original.getId() : replacement.getId());
            assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, original.getId()))
                    .isNull();
            assertThat(jdbc.queryForObject("SELECT phone FROM customers WHERE id=?", String.class, replacement.getId()))
                    .isNull();
            assertThat(jdbc.queryForObject("SELECT slip_id FROM counter_sessions WHERE id=?", Long.class, session))
                    .isNull();
        } finally {
            change.countDown();
            threads.shutdownNow();
            assertThat(threads.awaitTermination(15, TimeUnit.SECONDS)).isTrue();
        }
    }

    @Test void updateRefusesCustomerChangedWhileWaiting() throws Exception { refusesChangedCustomer("update"); }
    @Test void attachRefusesCustomerChangedWhileWaiting() throws Exception { refusesChangedCustomer("attach"); }
    @Test void backendFillRefusesCustomerChangedWhileWaiting() throws Exception { refusesChangedCustomer("fill"); }
    @Test void collectRefusesCustomerChangedWhileWaiting() throws Exception { refusesChangedCustomer("collect"); }
}
