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
import com.scrapmetalrecycling.service.SlipPrintService;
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
 * 一键「訂正（編集に戻す）」（大王 2026-12-20 問答卡）を実 DB で固定する。
 * 記入済み → 出納帳・入庫・未払の買掛金が外れ SAVED へ／印刷済み → SAVED／作廃・本当に払った買掛金は止める。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 一键訂正（編集に戻す）—— 記入済み・印刷済みを 1 手で SAVED へ（実 DB）")
class SlipReopenForEditIntegrationTest {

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
    @Autowired SlipPrintService printService;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate DAY = LocalDate.now().minusDays(3);

    private Customer customer(String method) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("一键訂正" + n);
        c.setPlateNo(String.format("%04d", 7300 + n));
        c.setDefaultPaymentMethod(method);
        customerMapper.insert(c);
        return c;
    }

    /** 3 日前の仕入伝票（100kg × 単価）。ledger=true なら印刷して出納帳へ記入まで */
    private SlipDTO slip(String method, String unitPrice, boolean ledger) {
        Customer c = customer(method);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("一键訂正鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(DAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("一键訂正の操作員");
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

    private long inboundRows(Long slipId) {
        return jdbc.queryForObject("SELECT count(*) FROM inventory_transactions WHERE slip_id = ?", Long.class, slipId);
    }

    @Test
    @DisplayName("記入済みの現金伝票 → 1 手で SAVED・印刷時刻なし・出納帳の行と入庫が消え・日結の変更に取消が出る・番号と日時は不変")
    void ledgerConfirmedCashReopens() {
        SlipDTO s = slip("CASH", "45", true);
        Slip before = slipMapper.selectById(s.getId());
        assertThat(before.getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(ledgerMapper.findBySlipId(s.getId())).isNotNull();

        SlipDTO r = slipService.reopenForEdit(s.getId(), before.getVersion(), "操作員甲");

        Slip after = slipMapper.selectById(s.getId());
        assertThat(r.getStatus()).isEqualTo("SAVED");
        assertThat(after.getStatus()).isEqualTo("SAVED");
        assertThat(after.getPrintedAt()).isNull();
        assertThat(after.getLedgerConfirmedAt()).isNull();
        assertThat(after.getSlipNo()).isEqualTo(before.getSlipNo());
        assertThat(after.getTransactionDate()).isEqualTo(before.getTransactionDate());
        assertThat(ledgerMapper.findBySlipId(s.getId())).isNull();
        assertThat(inboundRows(s.getId())).isZero();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'REOPEN_FOR_EDIT'",
                Long.class, s.getId())).isEqualTo(1L);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cash_audit_log WHERE entity_type = 'LEDGER' AND action = 'CANCEL' AND detail LIKE ?",
                Long.class, "%訂正のため編集に戻す%")).isPositive();
    }

    @Test
    @DisplayName("直して刷り直し・記入し直すと、出納帳の行は伝票の日へ入り直す（同じ番号）")
    void reopenEditReprintRecord() {
        SlipDTO s = slip("CASH", "45", true);
        slipService.reopenForEdit(s.getId(), null, "操作員甲");
        slipService.markAsPrinted(s.getId(), "CASH");
        slipService.confirmLedgerEntry(s.getSlipNo());
        Slip again = slipMapper.selectById(s.getId());
        assertThat(again.getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(ledgerMapper.findBySlipId(s.getId()).getEntryDate()).isEqualTo(DAY);
    }

    @Test
    @DisplayName("記入済みの月結（未払）→ 買掛金は取消して SAVED")
    void monthlyUnpaidReopens() {
        SlipDTO s = slip("MONTHLY", "300", true);
        slipService.reopenForEdit(s.getId(), null, "操作員甲");
        assertThat(slipMapper.selectById(s.getId()).getStatus()).isEqualTo("SAVED");
        assertThat(payableMapper.findBySlipId(s.getId()).getStatus()).isEqualTo("CANCELLED");
    }

    @Test
    @DisplayName("印刷済み（未記入）→ SAVED")
    void printedReopens() {
        SlipDTO s = slip("CASH", "45", false);
        assertThat(slipMapper.selectById(s.getId()).getStatus()).isEqualTo("PRINTED");
        slipService.reopenForEdit(s.getId(), null, "操作員甲");
        Slip after = slipMapper.selectById(s.getId());
        assertThat(after.getStatus()).isEqualTo("SAVED");
        assertThat(after.getPrintedAt()).isNull();
    }

    @Test
    @DisplayName("束で戻す: 1 枚目が本当に払った買掛金で断られたら、先に処理した続きの枚の出納帳・入庫も巻き戻る（半分記入を残さない）")
    void groupRollsBackWhole() {
        SlipDTO head = slip("MONTHLY", "100", true);
        SlipDTO rest = slip("CASH", "45", true);
        PurchasePayable p = payableMapper.findBySlipId(head.getId());
        Long paymentId = jdbc.queryForObject(
                "INSERT INTO purchase_payments (customer_id, customer_name, payment_date, method, amount, status) "
                        + "VALUES (?, ?, ?, 'CASH', ?, 'ACTIVE') RETURNING id",
                Long.class, p.getCustomerId(), p.getCustomerName(), LocalDate.now(), p.getAmount());
        jdbc.update("INSERT INTO purchase_payment_allocations (payment_id, payable_id, amount) VALUES (?, ?, ?)",
                paymentId, p.getId(), p.getAmount());
        jdbc.update("UPDATE purchase_payables SET status='PAID', paid_amount=amount WHERE id = ?", p.getId());
        long restInbound = inboundRows(rest.getId());

        java.util.LinkedHashMap<Long, Integer> group = new java.util.LinkedHashMap<>();
        group.put(rest.getId(), version(rest.getId()));
        assertThatThrownBy(() -> slipService.reopenGroupForEdit(head.getId(), version(head.getId()), group, "操作員甲"))
                .isInstanceOf(IllegalStateException.class);

        assertThat(slipMapper.selectById(rest.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(ledgerMapper.findBySlipId(rest.getId())).isNotNull();
        assertThat(inboundRows(rest.getId())).isEqualTo(restInbound);
        assertThat(slipMapper.selectById(head.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
    }

    @Test
    @DisplayName("束で戻す: 続きの枚の版がずれていたら束ごと止める・どの枚も変わらない")
    void groupStaleVersionBlocksWhole() {
        SlipDTO head = slip("CASH", "45", true);
        SlipDTO rest = slip("CASH", "45", true);
        java.util.LinkedHashMap<Long, Integer> group = new java.util.LinkedHashMap<>();
        group.put(rest.getId(), version(rest.getId()) - 1);
        assertThatThrownBy(() -> slipService.reopenGroupForEdit(head.getId(), version(head.getId()), group, "操作員甲"))
                .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class);
        assertThat(slipMapper.selectById(rest.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(slipMapper.selectById(head.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");

        group.put(rest.getId(), version(rest.getId()));
        slipService.reopenGroupForEdit(head.getId(), version(head.getId()), group, "操作員甲");
        assertThat(slipMapper.selectById(rest.getId()).getStatus()).isEqualTo("SAVED");
        assertThat(slipMapper.selectById(head.getId()).getStatus()).isEqualTo("SAVED");
        assertThat(ledgerMapper.findBySlipId(rest.getId())).isNull();
    }

    @Test
    @DisplayName("本当に払った買掛金がある記入済みは止める・何も変わらない")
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

        assertThatThrownBy(() -> slipService.reopenForEdit(s.getId(), null, "操作員甲"))
                .isInstanceOf(IllegalStateException.class);
        assertThat(slipMapper.selectById(s.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
        assertThat(ledgerMapper.findBySlipId(s.getId())).isNotNull();
    }

    @Test
    @DisplayName("作廃済みは止める・古い版数は 409")
    void voidAndStaleVersionBlock() {
        SlipDTO s = slip("CASH", "45", false);
        Integer v = version(s.getId());
        jdbc.update("UPDATE slips SET status='VOID' WHERE id = ?", s.getId());
        assertThatThrownBy(() -> slipService.reopenForEdit(s.getId(), null, "操作員甲"))
                .isInstanceOf(IllegalStateException.class).hasMessageContaining("作廃");

        SlipDTO t = slip("CASH", "45", false);
        assertThatThrownBy(() -> slipService.reopenForEdit(t.getId(), version(t.getId()) - 1, "操作員甲"))
                .isInstanceOf(com.scrapmetalrecycling.exception.SlipConflictException.class);
        assertThat(v).isNotNull();
    }

    @Test
    @DisplayName("🔴 日結済みの日でも照改・日結の変更一覧に「結算後」の取消が番号と差額つきで出る（大王卡「日结页标出差额」）")
    void afterCloseShowsDifference() {
        SlipDTO s = slip("CASH", "45", true); // 4,500 の現金の出
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, closed_by, closed_at) VALUES (?, 0, '締めた人', ?) "
                + "ON CONFLICT (count_date) DO NOTHING", DAY, DAY.atTime(18, 0));

        slipService.reopenForEdit(s.getId(), null, "操作員甲");

        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(DAY).get("items");
        Map<String, Object> cancel = items.stream()
                .filter(m -> "LEDGER_CANCEL".equals(m.get("kind")) && String.valueOf(s.getSlipNo()).equals(m.get("slipNo")))
                .findFirst().orElseThrow();
        assertThat(cancel).containsEntry("afterClose", true);
        // 現金の出 4,500 が無くなった＝あるべき残高は +4,500（取消と同じ向き）
        assertThat(new BigDecimal(String.valueOf(cancel.get("expectedDelta")))).isEqualByComparingTo("4500");
    }

    @Test
    @DisplayName("同じ番号で刷り直すと快照は新しい版（旧版は残る・中身が変わらなければ版は増えない）")
    void reprintAddsSnapshotVersion() {
        SlipDTO s = slip("CASH", "45", true);
        printService.renderPrintPdf(s.getId(), false, "操作員甲");
        String v1 = jdbc.queryForObject("SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id=? AND version=1", String.class, s.getId());

        slipService.reopenForEdit(s.getId(), null, "操作員甲");
        jdbc.update("UPDATE slips SET remarks='二回目の分を足した' WHERE id=?", s.getId());
        // 編集に戻すと SAVED → 画面は初回印刷（reprint=false）として刷る（SlipForm の isReprint は状態で判ずる）
        printService.renderPrintPdf(s.getId(), false, "操作員甲");

        assertThat(jdbc.queryForList("SELECT version FROM slip_print_snapshots WHERE slip_id=? ORDER BY version", Integer.class, s.getId()))
                .containsExactly(1, 2);
        assertThat(jdbc.queryForObject("SELECT snapshot_json FROM slip_print_snapshots WHERE slip_id=? AND version=1", String.class, s.getId()))
                .isEqualTo(v1);
        assertThat(jdbc.queryForObject("SELECT slip_no FROM slips WHERE id=?", Integer.class, s.getId())).isEqualTo(s.getSlipNo());
    }
}
