package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.exception.ReceivableLockedException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.service.PaymentService;
import com.scrapmetalrecycling.service.SlipService;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import com.scrapmetalrecycling.util.JstBusinessDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 売り伝票を直す／編集に戻すときの売掛金の守門を実 DB で（大王 2026-10-09 ③④・A 預審 2026-10-10）。
 * 拦された後は<b>伝票・明細・出荷・version のどれも動かない</b>こと（version が進むと次の保存が偽の 409 になる）。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 売り伝票の改単は売掛金の守門を通る（実 DB）")
class ReceivableEditGuardIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb").withUsername("postgres").withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CustomerMapper customerMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired PaymentService paymentService;
    @Autowired ShipmentMapper shipmentMapper;
    @Autowired PlatformTransactionManager transactionManager;

    private Customer customer(String name) {
        Customer c = new Customer();
        c.setName(name);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private CreateSlipRequest sale(Customer c, long unitPrice, String type) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("改単守門テスト銅");
        item.setGrossWeight(new BigDecimal("10"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(BigDecimal.valueOf(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(LocalDate.now(JstBusinessDate.ZONE).toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setOperatorName("開単担当");
        req.setSlipType(type);
        req.setPaymentMethod("MONTHLY");
        req.setItems(List.of(item));
        return req;
    }

    private SlipDTO createSale(Customer c, long unitPrice) { return slipService.create(sale(c, unitPrice, "SALE")); }

    private CreateSlipRequest edit(SlipDTO slip, Customer c, long unitPrice, String type) {
        CreateSlipRequest req = sale(c, unitPrice, type);
        req.setVersion(slip.getVersion());
        return req;
    }

    private long shipmentId(long slipId) {
        return jdbc.queryForObject("SELECT id FROM shipments WHERE slip_id=? AND source='SLIP'", Long.class, slipId);
    }

    private void pay(long shipmentId, long customerId, long amount) {
        long paymentId = jdbc.queryForObject(
                "INSERT INTO payments(customer_id, amount, payment_date, payment_method, created_at) VALUES (?,?,CURRENT_DATE,'BANK_TRANSFER',now()) RETURNING id",
                Long.class, customerId, amount);
        jdbc.update("INSERT INTO payment_allocations(payment_id, shipment_id, allocated_amount, created_at) VALUES (?,?,?,now())",
                paymentId, shipmentId, amount);
    }

    private Map<String, Object> snapshot(long slipId) {
        Map<String, Object> m = new java.util.LinkedHashMap<>();
        m.putAll(jdbc.queryForMap("SELECT version, total_amount, status FROM slips WHERE id=?", slipId));
        m.putAll(jdbc.queryForMap("SELECT total_incl_tax AS ship_total, status AS ship_status, invoice_id FROM shipments WHERE slip_id=? AND source='SLIP'", slipId));
        m.put("items", jdbc.queryForList("SELECT line_no, unit_price, amount FROM slip_items WHERE slip_id=? ORDER BY line_no", slipId).toString());
        return m;
    }

    @Test
    @DisplayName("入金も請求書も無ければ、直せて出荷の金額も追随する")
    void noPaymentNoInvoiceEditsAndShipmentFollows() {
        Customer c = customer("守門A");
        SlipDTO s = createSale(c, 100);
        SlipDTO after = slipService.update(s.getId(), edit(s, c, 200, "SALE"));
        assertThat(after.getTotalAmount()).isNotEqualByComparingTo(s.getTotalAmount());
        BigDecimal shipTotal = jdbc.queryForObject("SELECT total_incl_tax FROM shipments WHERE slip_id=?", BigDecimal.class, s.getId());
        assertThat(shipTotal).isEqualByComparingTo(after.getTotalAmount());
    }

    @Test
    @DisplayName("部分入金で、直した額が既収以上なら通り、出荷額が追随して状態は partial_paid のまま。消込は動かない")
    void partialPaymentAllowsEditAtOrAboveReceived() {
        Customer c = customer("守門B");
        SlipDTO s = createSale(c, 100);
        long ship = shipmentId(s.getId());
        pay(ship, c.getId(), 300);
        jdbc.update("UPDATE shipments SET status='partial_paid' WHERE id=?", ship);
        SlipDTO after = slipService.update(s.getId(), edit(s, c, 200, "SALE"));
        assertThat(jdbc.queryForObject("SELECT total_incl_tax FROM shipments WHERE id=?", BigDecimal.class, ship))
                .isEqualByComparingTo(after.getTotalAmount());
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, ship)).isEqualTo("partial_paid");
        assertThat(jdbc.queryForObject("SELECT sum(allocated_amount) FROM payment_allocations WHERE shipment_id=?", BigDecimal.class, ship))
                .isEqualByComparingTo("300");
    }

    @Test
    @DisplayName("直した額が既収より小さい → 409 SLIP_BELOW_RECEIVED。伝票・明細・出荷・version は一つも動かない")
    void belowReceivedIsRefusedAndNothingMoves() {
        Customer c = customer("守門C");
        SlipDTO s = createSale(c, 200);
        long ship = shipmentId(s.getId());
        pay(ship, c.getId(), 1500);
        jdbc.update("UPDATE shipments SET status='partial_paid' WHERE id=?", ship);
        Map<String, Object> before = snapshot(s.getId());
        assertThatThrownBy(() -> slipService.update(s.getId(), edit(s, c, 50, "SALE")))
                .isInstanceOfSatisfying(ReceivableLockedException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ReceivableLockedException.BELOW_RECEIVED));
        assertThat(snapshot(s.getId())).isEqualTo(before);
    }

    @Test
    @DisplayName("精算済み（settled。ADMIN の手動置位を含む）→ 409 SLIP_PAYMENT_SETTLED。何も動かない")
    void settledIsRefused() {
        Customer c = customer("守門D");
        SlipDTO s = createSale(c, 100);
        long ship = shipmentId(s.getId());
        jdbc.update("UPDATE shipments SET status='settled' WHERE id=?", ship);   // 尾差核銷で paid < 総額のまま settled の形
        Map<String, Object> before = snapshot(s.getId());
        assertThatThrownBy(() -> slipService.update(s.getId(), edit(s, c, 300, "SALE")))
                .isInstanceOfSatisfying(ReceivableLockedException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ReceivableLockedException.SETTLED));
        assertThat(snapshot(s.getId())).isEqualTo(before);
    }

    @Test
    @DisplayName("請求書に載っている → 409 SLIP_INVOICED（請求書番号つき）。何も動かない")
    void invoicedIsRefused() {
        Customer c = customer("守門E");
        SlipDTO s = createSale(c, 100);
        long ship = shipmentId(s.getId());
        long inv = jdbc.queryForObject("INSERT INTO invoices(invoice_no, customer_id, customer_name, status, created_at, updated_at) VALUES ('T-INV-1',?,?, 'ACTIVE', now(), now()) RETURNING id",
                Long.class, c.getId(), c.getName());
        jdbc.update("UPDATE shipments SET invoice_id=? WHERE id=?", inv, ship);
        Map<String, Object> before = snapshot(s.getId());
        assertThatThrownBy(() -> slipService.update(s.getId(), edit(s, c, 300, "SALE")))
                .isInstanceOfSatisfying(ReceivableLockedException.class, e -> {
                    assertThat(e.getCode()).isEqualTo(ReceivableLockedException.INVOICED);
                    assertThat(e.getMessage()).contains("T-INV-1");
                });
        assertThat(snapshot(s.getId())).isEqualTo(before);
    }

    @Test
    @DisplayName("売り→仕入の区分変更は「売り側の新額 0」として同じ守門を通る（入金があれば止まる／なければ出荷が消える）")
    void saleToPurchaseGoesThroughTheSameGuard() {
        Customer c = customer("守門F");
        SlipDTO paid = createSale(c, 100);
        pay(shipmentId(paid.getId()), c.getId(), 500);
        jdbc.update("UPDATE shipments SET status='partial_paid' WHERE slip_id=?", paid.getId());
        Map<String, Object> before = snapshot(paid.getId());
        assertThatThrownBy(() -> slipService.update(paid.getId(), edit(paid, c, 100, "PURCHASE")))
                .isInstanceOf(ReceivableLockedException.class);
        assertThat(snapshot(paid.getId())).isEqualTo(before);

        SlipDTO free = createSale(c, 100);
        slipService.update(free.getId(), edit(free, c, 100, "PURCHASE"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM shipments WHERE slip_id=? AND source='SLIP' AND status<>'voided'",
                Long.class, free.getId())).as("入金も請求書も無い売り→仕入は、売掛金の出荷が撤去される").isZero();
    }

    @Test
    @DisplayName("編集に戻す（印刷取消）: 請求書済み・精算済みは止まり、部分入金までは通る")
    void cancelPrintFollowsTheSameLock() {
        Customer c = customer("守門G");
        SlipDTO s1 = createSale(c, 100);
        jdbc.update("UPDATE slips SET status='PRINTED' WHERE id=?", s1.getId());
        jdbc.update("UPDATE shipments SET status='settled' WHERE slip_id=?", s1.getId());
        assertThatThrownBy(() -> slipService.cancelPrint(s1.getId()))
                .isInstanceOfSatisfying(ReceivableLockedException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ReceivableLockedException.SETTLED));
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, s1.getId())).isEqualTo("PRINTED");

        SlipDTO s2 = createSale(c, 100);
        jdbc.update("UPDATE slips SET status='PRINTED' WHERE id=?", s2.getId());
        pay(shipmentId(s2.getId()), c.getId(), 100);
        jdbc.update("UPDATE shipments SET status='partial_paid' WHERE slip_id=?", s2.getId());
        slipService.cancelPrint(s2.getId());
        assertThat(jdbc.queryForObject("SELECT status FROM slips WHERE id=?", String.class, s2.getId())).isEqualTo("SAVED");
    }

    @Test
    @DisplayName("境界: 直した新額 = 既収 なら通り、出荷は精算済みに判り直る。新額が既収より 1 円でも小さければ拦す")
    void editToExactlyTheReceivedAmountSettlesTheShipment() {
        Customer c = customer("守門I");
        long target = createSale(c, 200).getTotalAmount().longValueExact();       // 単価 200 のときの税込額（新額）
        SlipDTO s = createSale(c, 100);
        long ship = shipmentId(s.getId());
        pay(ship, c.getId(), target + 1);                                           // 既収 = 新額 + 1
        jdbc.update("UPDATE shipments SET status='partial_paid' WHERE id=?", ship);
        assertThatThrownBy(() -> slipService.update(s.getId(), edit(s, c, 200, "SALE")))
                .isInstanceOfSatisfying(ReceivableLockedException.class,
                        e -> assertThat(e.getCode()).isEqualTo(ReceivableLockedException.BELOW_RECEIVED));

        jdbc.update("UPDATE payment_allocations SET allocated_amount = ? WHERE shipment_id = ?", target, ship);   // 既収 = 新額
        slipService.update(s.getId(), edit(s, c, 200, "SALE"));
        assertThat(jdbc.queryForObject("SELECT status FROM shipments WHERE id=?", String.class, ship))
                .as("新額 = 既収 → updatePaymentStatus が精算済みへ").isEqualTo("settled");
    }

    @Test
    @DisplayName("入金の消込は、改単の守門が握っている出荷の行ロックが外れるまで待つ（判断と書き込みの間に入金が割り込まない）")
    void paymentAllocationWaitsForTheShipmentRowLock() throws Exception {
        Customer c = customer("守門J");
        SlipDTO s = createSale(c, 100);
        long ship = shipmentId(s.getId());
        long paymentId = jdbc.queryForObject(
                "INSERT INTO payments(customer_id, amount, payment_date, payment_method, created_at) VALUES (?,?,CURRENT_DATE,'BANK_TRANSFER',now()) RETURNING id",
                Long.class, c.getId(), 100);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        CountDownLatch locked = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        try {
            Future<?> holder = pool.submit(() -> new TransactionTemplate(transactionManager).executeWithoutResult(st -> {
                shipmentMapper.lockById(ship);          // 守門（lockDerivedBySlipId）と同じ行
                locked.countDown();
                try { release.await(10, TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                // 改単が額を下げて確定する、を模す。錠が効いていれば入金は<b>この新しい額</b>で残高を読む
                jdbc.update("UPDATE shipments SET total_incl_tax = 50 WHERE id = ?", ship);
            }));
            assertThat(locked.await(10, TimeUnit.SECONDS)).isTrue();
            Future<?> pay = pool.submit(() -> paymentService.manualAllocate(paymentId,
                    List.of(PaymentDTO.AllocationRequest.builder().shipmentId(ship).amount(new BigDecimal("100")).build())));
            assertThatThrownBy(() -> pay.get(800, TimeUnit.MILLISECONDS))
                    .as("ロックが外れるまで入金は待たされる（先に読んで古い額で消込、にならない）").isInstanceOf(TimeoutException.class);
            release.countDown();
            holder.get(10, TimeUnit.SECONDS);
            // 錠が効いていれば: 入金は額が 50 に下がった後の残高（50）を読み、100 の消込を拒否する。
            // 錠なしで先に古い額（1,100）を読んでいたら 100 の消込が通って「既収 > 新額」になる（A 指摘の競合）
            assertThatThrownBy(() -> pay.get(10, TimeUnit.SECONDS))
                    .hasRootCauseInstanceOf(IllegalStateException.class)
                    .hasMessageContaining("未払い残高");
            assertThat(jdbc.queryForObject("SELECT count(*) FROM payment_allocations WHERE shipment_id=?", Long.class, ship)).isZero();
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }
}
