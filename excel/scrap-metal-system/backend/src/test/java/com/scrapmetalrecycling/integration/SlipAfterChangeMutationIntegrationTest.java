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
 * 事後の支払方法・売買の訂正（裁定 266）で、変異を入れても緑のままだった所（11-18 注文線の変異 m23）。
 * 作廃の門・跨日で動かした出納帳の日を守る・現金が動かなかった日には監査を書かない。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 事後の訂正の門 —— 変異で緑のままだった所（実 DB）")
class SlipAfterChangeMutationIntegrationTest {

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
        c.setPlateNo(String.format("%04d", 7300 + n));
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

    /** 生の監査（cash_audit_log の AFTER_CHANGE）。画面の時系列は 0 の行を隠すかもしれないので表を直接読む */
    private List<String> rawAfterChanges(Long slipId) {
        return jdbc.queryForList("SELECT detail FROM cash_audit_log WHERE action = 'AFTER_CHANGE' AND detail LIKE ? ORDER BY id",
                String.class, "slipId=" + slipId + " %");
    }

    @Test
    @DisplayName("作廃した伝票は支払方法を変えられない（先に復元）・何も変わらない")
    void voidedSlipCannotChangeMethod() {
        SlipDTO s = slip("CASH", "100", false);
        jdbc.update("UPDATE slips SET status = 'VOID' WHERE id = ?", s.getId());
        assertThatThrownBy(() -> slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員甲"))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("作廃済み");
        assertThat(slipMapper.selectById(s.getId()).getPaymentMethod()).isEqualTo("CASH");
    }

    @Test
    @DisplayName("跨日で前日へ動かした出納帳の行は、現金 → 月結に直しても動かした日のまま")
    void movedEntryDateSurvivesCashToMonthly() {
        SlipDTO s = slip("CASH", "100", true);
        LocalDate moved = DAY.minusDays(1);
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", moved, s.getId());

        slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員甲");

        CashLedgerEntry e = ledgerMapper.findBySlipId(s.getId());
        assertThat(e.getPaymentMethod()).isEqualTo("MONTHLY");
        assertThat(e.getEntryDate()).isEqualTo(moved);
    }

    @Test
    @DisplayName("跨日で動かした行を直しても、現金が動かなかった日には監査の行を書かない（0 の行が無い）")
    void noZeroDeltaAuditRows() {
        SlipDTO s = slip("CASH", "100", true);
        jdbc.update("UPDATE cash_ledger_entries SET entry_date = ? WHERE slip_id = ?", DAY.minusDays(1), s.getId());
        slipService.changePaymentMethodAfterTheFact(s.getId(), "MONTHLY", version(s.getId()), "操作員甲");
        List<String> rows = rawAfterChanges(s.getId());
        assertThat(rows).isNotEmpty();
        assertThat(rows).noneMatch(d -> d.contains("expectedDelta=0 ") || d.contains("expectedDelta=0.00 "));
    }

    @Test
    @DisplayName("販売 → 仕入で出納帳へ入り直したら、その日の監査に −合計が出る")
    void saleBackToPurchaseAuditsTheLedgerDay() {
        SlipDTO s = slip("CASH", "100", true); // 10,000
        slipService.changeSlipTypeAfterTheFact(s.getId(), "SALE", version(s.getId()), "操作員甲");
        int afterSale = rawAfterChanges(s.getId()).size();
        slipService.changeSlipTypeAfterTheFact(s.getId(), "PURCHASE", version(s.getId()), "操作員乙");
        List<String> rows = rawAfterChanges(s.getId());
        assertThat(rows).hasSize(afterSale + 1);
        assertThat(rows.get(rows.size() - 1)).contains("expectedDelta=-10000");
    }
}
