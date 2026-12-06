package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.PayLaterRowDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.PurchasePayable;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PurchasePayableMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.PayLaterService;
import com.scrapmetalrecycling.service.SlipService;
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
 * 後日払い（大王 2026-09-27）を実 DB で端から端まで流す:
 * 開単（約定日つき）→ 待ちの買掛金 → ふつうの記入は拒む・未記入の催促と買掛金一覧には出ない →
 * 支払う（払った日に現金で出納帳へ 1 行・待ちは支払済み・担当）→ 2 度目は拒む → 出納帳から外すと待ちへ戻る →
 * 作廃すると待ちは取り消し。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 後日払い —— 開単・待ち・支払う・二重払い防止・取消・作廃（実 DB）")
class PayLaterFlowIntegrationTest {

    @Container
    @SuppressWarnings("resource")
    static final PostgreSQLContainer<?> POSTGRES =
            SharedPostgresContainer.migrated("postgres:15-alpine")
                    .withDatabaseName("scrapmetaldb")
                    .withUsername("postgres")
                    .withPassword("postgres");

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.baseline-on-migrate", () -> "false");
    }

    @Autowired SlipService slipService;
    @Autowired CashManagementService cashManagementService;
    @Autowired PayLaterService payLaterService;
    @Autowired CustomerMapper customerMapper;
    @Autowired PurchasePayableMapper payableMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired JdbcTemplate jdbc;

    private static LocalDate today() {
        return LocalDate.now(JstBusinessDate.ZONE);
    }

    private SlipDTO payLaterSlip(String plate, String dueDate) {
        return slip(plate, "PAY_LATER", dueDate);
    }

    private SlipDTO cashSlip(String plate) {
        return slip(plate, "CASH", null);
    }

    private SlipDTO slip(String plate, String method, String dueDate) {
        Customer c = new Customer();
        c.setName("後日払い商店" + plate);
        c.setPlateNo(plate);
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("後日払いテスト銅");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("600"));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(today().toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(plate);
        req.setOperatorName("開単担当");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(method);
        req.setPayLaterDueDate(dueDate);
        req.setItems(List.of(item));
        return slipService.create(req);
    }

    /** 伝票の入庫行: [全部, 出納帳に結び付かない物] */
    private long[] inbound(Long slipId) {
        Long all = jdbc.queryForObject("SELECT COUNT(*) FROM inventory_transactions WHERE slip_id = ? AND transaction_type = 'INBOUND'",
                Long.class, slipId);
        Long unledgered = jdbc.queryForObject("SELECT COUNT(*) FROM inventory_transactions WHERE slip_id = ? "
                + "AND transaction_type = 'INBOUND' AND ledger_entry_id IS NULL", Long.class, slipId);
        return new long[] {all, unledgered};
    }

    private BigDecimal expectedToday() {
        return (BigDecimal) cashManagementService.getDailySummary(today()).get("expectedRemaining");
    }

    @Test
    @DisplayName("開単→待ち→支払う→二重払い防止→外すと待ちへ→作廃で取消")
    void fullFlow() {
        SlipDTO slip = payLaterSlip("5101", today().plusDays(2).toString());
        assertThat(slip.getPayLaterDueDate()).as("保存の応答にも予定日が載る").isEqualTo(today().plusDays(2));
        PurchasePayable waiting = payableMapper.findBySlipId(slip.getId());
        assertThat(waiting.getStatus()).isEqualTo("UNPAID");
        assertThat(waiting.getDueDate()).isEqualTo(today().plusDays(2));
        assertThat(waiting.getAmount()).isEqualByComparingTo("60000");
        // 単票の応答に予定日が載る（開単画面で開き直したときに出す）
        assertThat(slipService.getById(slip.getId()).getPayLaterDueDate()).isEqualTo(today().plusDays(2));
        assertThat(slipService.getById(slip.getId()).getPayLaterPaidAt()).isNull();

        // 昨日開いた伝票にする —— 出納帳の日が「伝票の日」ではなく「払った日」になることを確かめるため
        jdbc.update("UPDATE slips SET transaction_date = transaction_date - INTERVAL '1 day' WHERE id = ?", slip.getId());
        assertThat(inbound(slip.getId())).as("印刷前は入庫しない").containsExactly(0L, 0L);
        slipService.markAsPrinted(slip.getId(), null);
        // 🔴 印刷の日に入庫（大王 2026-09-27 12:5x「印刷当天就入库」）—— 出納帳に結び付かない行
        assertThat(inbound(slip.getId())).as("印刷で入庫").containsExactly(1L, 1L);
        // ふつうの記入は通さない（払った日に「支払う」で入る）
        assertThatThrownBy(() -> cashManagementService.confirmSlipToLedger(slip.getId()))
                .hasMessageContaining("未払い一覧");
        // 未記入の催促・買掛金の一覧と自動充当には出ない
        assertThat(cashManagementService.getLedgerPendingPrinted(false))
                .extracting(LedgerAnalyticsDTO.PendingPrintedRow::getId).doesNotContain(slip.getId());
        assertThat(payableMapper.findOpen(null)).extracting(PurchasePayable::getSlipId).doesNotContain(slip.getId());
        // 未払い一覧には出る
        assertThat(payLaterService.list("open")).extracting(PayLaterRowDTO::getSlipId).contains(slip.getId());

        BigDecimal before = expectedToday();
        BigDecimal stampBefore = (BigDecimal) cashManagementService.getDailySummary(today()).get("stampDeductionTotal");
        PayLaterRowDTO paid = payLaterService.pay(slip.getId(), "支払担当");
        assertThat(paid.getStatus()).isEqualTo("PAID");
        assertThat(paid.getPaidBy()).isEqualTo("支払担当");
        assertThat(paid.getPaidAt()).isNotNull();

        assertThat(inbound(slip.getId())).as("支払で入庫を二重にしない").containsExactly(1L, 1L);
        CashLedgerEntry row = ledgerMapper.findBySlipId(slip.getId());
        assertThat(row.getEntryDate()).as("帳簿の日は払った日").isEqualTo(today());
        assertThat(row.getPaymentMethod()).as("現金として日結に乗る").isEqualTo("CASH");
        assertThat(row.getSlipNo()).isEqualTo(slip.getSlipNo());
        assertThat(expectedToday()).as("日結の理論残高が伝票合計ぶん減る").isEqualByComparingTo(before.subtract(new BigDecimal("60000"))); // v3: 伝票合計で減らす
        assertThat((BigDecimal) cashManagementService.getDailySummary(today()).get("stampDeductionTotal"))
                .as("印紙代 200 は払った日に取り出す額へ乗る（伝票の日ではない）")
                .isEqualByComparingTo(stampBefore.add(new BigDecimal("200")));
        assertThat(cashManagementService.getLedgerEntries(today()))
                .filteredOn(e -> slip.getId().equals(e.getSlipId()))
                .extracting(CashLedgerEntry::getPayLater).as("出納帳の支払欄は後日払いと名乗る").containsExactly(Boolean.TRUE);
        assertThat(slipService.getById(slip.getId()).getPayLaterPaidAt()).isNotNull();

        // 2 度目は拒む
        assertThatThrownBy(() -> payLaterService.pay(slip.getId(), "別の人"))
                .hasMessageContaining("支払済み");
        assertThat(payLaterService.findBySlipNo(slip.getSlipNo()).getPaidBy()).isEqualTo("支払担当");

        // 出納帳から外す → 待ちへ戻る
        cashManagementService.cancelLedgerBySlipId(slip.getId());
        PurchasePayable back = payableMapper.findBySlipId(slip.getId());
        assertThat(back.getStatus()).isEqualTo("UNPAID");
        assertThat(back.getPaidAmount()).isEqualByComparingTo("0");
        assertThat(back.getPaidAt()).isNull();
        assertThat(back.getPaidBy()).as("未払いへ戻した行に担当を残さない").isNull();
        assertThat(expectedToday()).isEqualByComparingTo(before);
        assertThat(inbound(slip.getId())).as("支払を取り消しても品物は残る").containsExactly(1L, 1L);

        // 作廃 → 待ちは取り消し
        slipService.delete(slip.getId(), "テスト", "作廃担当");
        assertThat(payableMapper.findBySlipId(slip.getId()).getStatus()).isEqualTo("CANCELLED");
        assertThat(inbound(slip.getId())).as("作廃で入庫も消す").containsExactly(0L, 0L);
        assertThat(payLaterService.list("open")).extracting(PayLaterRowDTO::getSlipId).doesNotContain(slip.getId());
    }

    @Test
    @DisplayName("入庫: 印刷取消で消す・刷り直すと入れ直す／現金の伝票は従来どおり出納帳へ記入で入庫")
    void inboundFollowsPrinting() {
        SlipDTO later = payLaterSlip("5106", null);
        slipService.markAsPrinted(later.getId(), null);
        assertThat(inbound(later.getId())).containsExactly(1L, 1L);
        slipService.cancelPrint(later.getId());
        assertThat(inbound(later.getId())).as("印刷取消で消す").containsExactly(0L, 0L);
        slipService.markAsPrinted(later.getId(), null);
        assertThat(inbound(later.getId())).as("刷り直すと入れ直す").containsExactly(1L, 1L);

        // テストの回で作った伝票（V123）は現実を動かさない —— 印刷しても入庫しない（A 査読 #399）
        SlipDTO test = payLaterSlip("5108", null);
        jdbc.update("UPDATE slips SET is_test = TRUE WHERE id = ?", test.getId());
        slipService.markAsPrinted(test.getId(), null);
        assertThat(inbound(test.getId())).as("テスト伝票は入庫しない").containsExactly(0L, 0L);

        // 現金: 印刷では入庫しない・記入で出納帳由来の入庫（従来の口径のまま）
        SlipDTO cash = cashSlip("5107");
        slipService.markAsPrinted(cash.getId(), null);
        assertThat(inbound(cash.getId())).as("現金は印刷で入庫しない").containsExactly(0L, 0L);
        cashManagementService.confirmSlipToLedger(cash.getId());
        assertThat(inbound(cash.getId())).as("現金は記入で入庫（出納帳に結び付く）").containsExactly(1L, 0L);
    }

    @Test
    @DisplayName("約定日: 空なら翌日・31 日先は保存ごと拒む・今日期日と期限切れの件数")
    void dueDatesAndSummary() {
        SlipDTO tomorrow = payLaterSlip("5102", null);
        assertThat(payableMapper.findBySlipId(tomorrow.getId()).getDueDate()).isEqualTo(today().plusDays(1));
        assertThatThrownBy(() -> payLaterSlip("5103", today().plusDays(31).toString()))
                .hasMessageContaining("30 日");

        SlipDTO dueToday = payLaterSlip("5104", today().toString());
        SlipDTO late = payLaterSlip("5105", today().toString());
        jdbc.update("UPDATE purchase_payables SET due_date = ? WHERE slip_id = ?", today().minusDays(2), late.getId());
        Map<String, Long> s = payLaterService.summary();
        assertThat(s.get("dueToday")).isGreaterThanOrEqualTo(1L);
        assertThat(s.get("overdue")).isGreaterThanOrEqualTo(1L);
        assertThat(payLaterService.list("open")).extracting(PayLaterRowDTO::getSlipId)
                .containsSubsequence(late.getId(), dueToday.getId());
    }
}
