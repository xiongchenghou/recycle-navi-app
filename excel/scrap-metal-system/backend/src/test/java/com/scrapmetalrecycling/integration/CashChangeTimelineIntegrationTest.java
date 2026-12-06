package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashChangeTimelineService;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.SlipService;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 今日の変更（v3 ⑥）: 出納帳の取消と補記が、印紙控除の変化まで含めた「あるべき残高の動き」を監査に残し、
 * GET /cash/changes の組み立てがそれを時刻順に返す。実 DB で固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 今日の変更 —— 取消・補記があるべき残高をいくら動かしたか（実 DB）")
class CashChangeTimelineIntegrationTest {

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
    @Autowired CashManagementService cash;
    @Autowired CashChangeTimelineService timeline;
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired CashAuditLogMapper auditMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate TODAY = LocalDate.now();

    private Customer customer(String method) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("変更時系列" + n);
        c.setPlateNo(String.format("%04d", 6000 + n));
        c.setDefaultPaymentMethod(method);
        customerMapper.insert(c);
        return c;
    }

    private SlipDTO ledgerSlip(String method, String unitPrice) {
        Customer c = customer(method);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("変更時系列鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal(unitPrice));
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(c.getId());
        req.setCustomerName(c.getName());
        req.setPlateNo(c.getPlateNo());
        req.setOperatorName("監査テスト操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(method);
        req.setItems(List.of(item));
        SlipDTO created = slipService.create(req);
        slipService.markAsPrinted(created.getId(), method);
        slipService.confirmLedgerEntry(created.getSlipNo());
        return created;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> itemFor(String kind, Integer slipNo) {
        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(TODAY).get("items");
        return items.stream().filter(m -> kind.equals(m.get("kind")) && String.valueOf(slipNo).equals(m.get("slipNo")))
                .findFirst().orElseThrow();
    }

    @Test
    @DisplayName("現金 6 万円の伝票（第 3 版の日）: 取消は +60,000（伝票合計）、補記は −60,000。どちらも人と時刻つきで時系列に出る")
    void cancelAndSupplementRecordNetDeltaIncludingStamp() {
        SlipDTO slip = ledgerSlip("CASH", "600"); // 100kg × 600 = 60,000（5 万以上 → 印紙控除 200）
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());

        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "二重に記入");
        Map<String, Object> cancel = itemFor("LEDGER_CANCEL", slip.getSlipNo());
        assertThat((BigDecimal) cancel.get("expectedDelta")).isEqualByComparingTo("60000");
        assertThat(cancel).containsEntry("by", "操作員甲").containsEntry("reason", "二重に記入").containsEntry("removal", true);

        var outcome = cash.supplementLedgerEntry(slip.getId(), "操作員乙");
        assertThat(outcome.entry()).isNotNull();
        assertThat(ledgerMapper.findBySlipId(slip.getId())).isNotNull();
        Map<String, Object> add = itemFor("LEDGER_ADD", slip.getSlipNo());
        assertThat((BigDecimal) add.get("expectedDelta")).isEqualByComparingTo("-60000");
        assertThat(add).containsEntry("by", "操作員乙").containsEntry("removal", false);
        assertThat((BigDecimal) add.get("amount")).isEqualByComparingTo("60000");
    }

    @Test
    @DisplayName("月結の伝票の取消は、あるべき残高を動かさない（0）")
    void nonCashCancelHasZeroDelta() {
        SlipDTO slip = ledgerSlip("MONTHLY", "30");
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());
        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "月結の取り違え");
        assertThat((BigDecimal) itemFor("LEDGER_CANCEL", slip.getSlipNo()).get("expectedDelta")).isEqualByComparingTo("0");
    }

    @Test
    @DisplayName("通常の記入（開単・印刷画面から）は時系列に出ない")
    void ordinaryConfirmIsNotListed() {
        SlipDTO slip = ledgerSlip("CASH", "31");
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(TODAY).get("items");
        assertThat(items).noneMatch(m -> String.valueOf(slip.getSlipNo()).equals(m.get("slipNo")));
    }

    @Test
    @DisplayName("旧ページでこの日から別の日へ移した補充は、移す前の日の時系列に「移動・減った」で出る（記録の日付は移した先）")
    @SuppressWarnings("unchecked")
    void depositMovedToAnotherDayShowsOnTheOldDay() {
        LocalDate next = TODAY.plusDays(1);
        auditMapper.insert(CashAuditLog.builder().entityType("DEPOSIT").entityId(987654L).action("UPDATE")
                .entryDate(next).amount(new BigDecimal("30000"))
                .detail("before: date=" + TODAY + " amount=30000 type=ADDITIONAL notes=現金補充")
                .operatorName("旧ページ").createdAt(LocalDateTime.now()).build());
        List<Map<String, Object>> items = (List<Map<String, Object>>) timeline.timeline(TODAY).get("items");
        Map<String, Object> moved = items.stream().filter(m -> String.valueOf(next).equals(m.get("label")))
                .findFirst().orElseThrow();
        assertThat(moved).containsEntry("kind", "REPLENISH_EDIT").containsEntry("removal", true);
        assertThat((BigDecimal) moved.get("expectedDelta")).isEqualByComparingTo("-30000");
    }
}
