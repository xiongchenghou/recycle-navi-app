package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashChangeTimelineService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 事後の支払方法・売買の訂正（裁定 266〔仮番〕・大王 2026-11-11「改就在原地改，查也在原时间查」）を実 DB で固定する。
 * 伝票の日は 3 日前 —— 直した後も伝票の日時・出納帳の日が「今日」に化けないこと。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 事後の支払方法・売買の訂正 —— その場で直し、日時は動かさない（実 DB）")
class SlipAfterChangeIntegrationTest {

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
    @Autowired CashChangeTimelineService timeline;
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired PurchasePayableMapper payableMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate DAY = LocalDate.now().minusDays(3);

    private Customer customer(String method) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("事後訂正" + n);
        c.setPlateNo(String.format("%04d", 7100 + n));
        c.setDefaultPaymentMethod(method);
        customerMapper.insert(c);
        return c;
    }

    /** 3 日前の仕入伝票（100kg × 単価）。ledger=true なら印刷して出納帳へ記入まで */
    private SlipDTO slip(String method, String unitPrice, boolean ledger) {
        Customer c = customer(method);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("事後訂正鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(DAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("事後訂正の操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(method);
        req.setItems(List.of(item));
        SlipDTO created = slipService.create(req);
        // Web の開単は今の時刻で作る。3 日前の伝票にする（古い伝票を後から直す場面）
        jdbc.update("UPDATE slips SET transaction_date = ? WHERE id = ?", DAY.atTime(10, 30), created.getId());
        slipService.markAsPrinted(created.getId(), method);
        if (ledger) slipService.confirmLedgerEntry(created.getSlipNo());
        return created;
    }

    private Integer version(Long id) {
        return slipMapper.selectById(id).getVersion();
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> afterChanges(Integer slipNo) {
        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(DAY).get("items");
        return items.stream()
                .filter(m -> "LEDGER_AFTER_CHANGE".equals(m.get("kind")) && String.valueOf(slipNo).equals(m.get("slipNo")))
                .toList();
    }

    @Test
    @DisplayName("記入済みの月結 → 現金: 行は伝票の日に現金で入り、買掛金は取消、伝票の日時は不変、今日の変更に −合計")
    void monthlyToCashKeepsSlipDate() {
        SlipDTO s = slip("MONTHLY", "300", true); // 30,000
        LocalDateTime before = slipMapper.selectById(s.getId()).getTransactionDate();
        LocalDateTime confirmedBefore = ledgerMapper.findBySlipId(s.getId()).getConfirmedAt();
        assertThat(payableMapper.findBySlipId(s.getId()).getStatus()).isEqualTo("UNPAID");

        Map<String, Object> r = slipService.changePaymentMethodAfterTheFact(s.getId(), "CASH", version(s.getId()), "操作員甲");

        assertThat(r).containsEntry("changed", true);
        Slip after = slipMapper.selectById(s.getId());
        assertThat(after.getPaymentMethod()).isEqualTo("CASH");
        assertThat(after.getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(after.getTransactionDate()).isEqualTo(before);
        CashLedgerEntry e = ledgerMapper.findBySlipId(s.getId());
        assertThat(e.getEntryDate()).isEqualTo(DAY);
        assertThat(e.getPaymentMethod()).isEqualTo("CASH");
        assertThat(e.getConfirmedAt()).isEqualTo(confirmedBefore); // 記入の時刻も「今」に化けない
        assertThat(payableMapper.findBySlipId(s.getId()).getStatus()).isEqualTo("CANCELLED");
        List<Map<String, Object>> rows = afterChanges(s.getSlipNo());
        assertThat(rows).hasSize(1);
        assertThat((BigDecimal) rows.get(0).get("expectedDelta")).isEqualByComparingTo("-30000");
        assertThat(rows.get(0)).containsEntry("by", "操作員甲");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'CHANGE_PAYMENT_METHOD'",
                Long.class, s.getId())).isEqualTo(1L);
    }

    @Test
    @DisplayName("記入済みの現金 → 月結: 行は月結になり買掛金が立つ、今日の変更に +合計、伝票の日のまま")
    void cashToMonthlyCreatesPayable() {
        SlipDTO s = slip("CASH", "200", true); // 20,000
        slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員乙");

        CashLedgerEntry e = ledgerMapper.findBySlipId(s.getId());
        assertThat(e.getEntryDate()).isEqualTo(DAY);
        assertThat(e.getPaymentMethod()).isEqualTo("MONTHLY");
        PurchasePayable p = payableMapper.findBySlipId(s.getId());
        assertThat(p.getStatus()).isEqualTo("UNPAID");
        assertThat(p.getAmount()).isEqualByComparingTo("20000");
        assertThat((BigDecimal) afterChanges(s.getSlipNo()).get(0).get("expectedDelta")).isEqualByComparingTo("20000");
    }

    @Test
    @DisplayName("月結 ↔ 振込は現金に関わらないので、今日の変更には出ない")
    void monthlyToTransferHasNoCashRow() {
        SlipDTO s = slip("MONTHLY", "100", true);
        slipService.changePaymentMethodAfterTheFact(s.getId(), "TRANSFER", version(s.getId()), "操作員甲");
        assertThat(ledgerMapper.findBySlipId(s.getId()).getPaymentMethod()).isEqualTo("TRANSFER");
        assertThat(payableMapper.findBySlipId(s.getId()).getStatus()).isEqualTo("UNPAID");
        assertThat(afterChanges(s.getSlipNo())).isEmpty();
    }

    @Test
    @DisplayName("補録の「支払済」（支払の配分なし）の月結は現金へ直せる・買掛金は取消")
    void backfilledPaidWithoutAllocationCanChange() {
        SlipDTO s = slip("MONTHLY", "100", true);
        jdbc.update("UPDATE purchase_payables SET status='PAID', paid_amount=amount, paid_at=now() WHERE slip_id = ?", s.getId());
        slipService.changePaymentMethodAfterTheFact(s.getId(), "CASH", version(s.getId()), "操作員甲");
        PurchasePayable p = payableMapper.findBySlipId(s.getId());
        assertThat(p.getStatus()).isEqualTo("CANCELLED");
        assertThat(p.getPaidAmount()).isEqualByComparingTo("0");
        assertThat(p.getPaidAt()).isNull();
    }

    @Test
    @DisplayName("買掛金画面で本当に払った月結（取り消されていない支払の配分あり）は止める・何も変わらない")
    void realPaymentBlocks() {
        SlipDTO s = slip("MONTHLY", "100", true);
        PurchasePayable p = payableMapper.findBySlipId(s.getId());
        Long paymentId = jdbc.queryForObject(
                "INSERT INTO purchase_payments (customer_id, customer_name, payment_date, method, amount, status) "
                        + "VALUES (?, ?, ?, 'CASH', ?, 'ACTIVE') RETURNING id",
                Long.class, p.getCustomerId(), p.getCustomerName(), LocalDate.now(), p.getAmount());
        jdbc.update("INSERT INTO purchase_payment_allocations (payment_id, payable_id, amount) VALUES (?, ?, ?)",
                paymentId, p.getId(), p.getAmount());
        jdbc.update("UPDATE purchase_payables SET status='PAID', paid_amount=amount WHERE id = ?", p.getId());

        assertThat((String) slipService.afterChangePreview(s.getId()).get("paymentBlock")).contains("買掛金");
        assertThatThrownBy(() -> slipService.changePaymentMethodAfterTheFact(s.getId(), "CASH", version(s.getId()), "操作員甲"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("買掛金");
        assertThat(slipMapper.selectById(s.getId()).getPaymentMethod()).isEqualTo("MONTHLY");
    }

    @Test
    @DisplayName("記入前（印刷済み）の現金 → 月結: 方法だけ変わり、出納帳には入らない")
    void printedNotLedgeredChangesMethodOnly() {
        SlipDTO s = slip("CASH", "100", false);
        Map<String, Object> pv = slipService.afterChangePreview(s.getId());
        assertThat(pv.get("paymentBlock")).isNull();
        assertThat(pv.get("ledgerDate")).isNull();
        assertThat((BigDecimal) pv.get("totalAmount")).isEqualByComparingTo("10000");
        assertThat((BigDecimal) pv.get("otherTypeTotal")).isEqualByComparingTo("11000"); // 販売は外税 10%
        slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員甲");
        Slip after = slipMapper.selectById(s.getId());
        assertThat(after.getPaymentMethod()).isEqualTo("MONTHLY");
        assertThat(after.getStatus()).isEqualTo("PRINTED");
        assertThat(ledgerMapper.findBySlipId(s.getId())).isNull();
    }

    @Test
    @DisplayName("記入済みの月結の仕入 → 販売 → 仕入: 現金へ直して売りへ・戻すと伝票の日の出納帳へ入り直す（日時は不変）")
    void purchaseToSaleAndBack() {
        SlipDTO s = slip("MONTHLY", "100", true);
        LocalDateTime before = slipMapper.selectById(s.getId()).getTransactionDate();

        slipService.changeSlipTypeAfterTheFact(s.getId(), "SALE", version(s.getId()), "操作員甲");
        Slip sale = slipMapper.selectById(s.getId());
        assertThat(sale.getSlipType()).isEqualTo("SALE");
        assertThat(sale.getPaymentMethod()).isEqualTo("CASH");
        assertThat(sale.getSaleConfirmedAt()).isNotNull();
        assertThat(sale.getTransactionDate()).isEqualTo(before);
        assertThat(ledgerMapper.findBySlipId(s.getId())).isNull();
        assertThat(payableMapper.findBySlipId(s.getId()).getStatus()).isEqualTo("CANCELLED");

        slipService.changeSlipTypeAfterTheFact(s.getId(), "PURCHASE", version(s.getId()), "操作員乙");
        Slip back = slipMapper.selectById(s.getId());
        assertThat(back.getSlipType()).isEqualTo("PURCHASE");
        assertThat(back.getSaleConfirmedAt()).isNull();
        assertThat(back.getTransactionDate()).isEqualTo(before);
        CashLedgerEntry e = ledgerMapper.findBySlipId(s.getId());
        assertThat(e).isNotNull();
        assertThat(e.getEntryDate()).isEqualTo(DAY);
        assertThat(e.getPaymentMethod()).isEqualTo("CASH");
    }

    @Test
    @DisplayName("販売伝票を現金以外へは変えられない")
    void saleOnlyCash() {
        SlipDTO s = slip("CASH", "100", true);
        slipService.changeSlipTypeAfterTheFact(s.getId(), "SALE", version(s.getId()), "操作員甲");
        assertThatThrownBy(() -> slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員甲"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("現金だけ");
    }
}
