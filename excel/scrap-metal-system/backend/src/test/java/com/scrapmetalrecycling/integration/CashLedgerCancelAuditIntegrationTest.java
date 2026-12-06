package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashAuditLog;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CashAuditLogMapper;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.InventoryTransactionMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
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
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * 記帳取消を操作員にも開く（大王 2026-10-07）代わりに、理由を必須にして cash_audit_log へ
 * 人・時刻・理由・撤庫存／買掛の結果を残す。取消と同じトランザクション。実 DB で固定する。
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 記帳取消の理由・監査・結算後変更の印（実 DB）")
class CashLedgerCancelAuditIntegrationTest {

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
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired CashAuditLogMapper auditMapper;
    @Autowired InventoryTransactionMapper inventoryMapper;
    @Autowired JdbcTemplate jdbc;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate TODAY = LocalDate.now();

    private Customer customer(String method) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("取消監査" + n);
        c.setPlateNo(String.format("%04d", 3000 + n));
        c.setDefaultPaymentMethod(method);
        customerMapper.insert(c);
        return c;
    }

    private SlipDTO ledgerSlip(String method) {
        Customer c = customer(method);
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName("取消監査鉄");
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal("30"));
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

    private List<CashAuditLog> ledgerAudits(Long entryId) {
        return auditMapper.selectList(new com.baomidou.mybatisplus.core.conditions.query.QueryWrapper<CashAuditLog>()
                .eq("entity_type", "LEDGER").eq("entity_id", entryId));
    }

    @Test
    @DisplayName("行指定の取消: 理由つきで取り消すと、出納帳・在庫が消え、伝票は印刷済みへ戻り、監査 1 行に人・理由・結果が残る")
    void cancelByEntryWritesAudit() {
        SlipDTO slip = ledgerSlip("CASH");
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());
        assertThat(inventoryMapper.findByLedgerEntryId(entry.getId())).isNotEmpty();

        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "客の申し出で金額違い");

        assertThat(ledgerMapper.selectById(entry.getId())).isNull();
        assertThat(inventoryMapper.findByLedgerEntryId(entry.getId())).isEmpty();
        assertThat(slipMapper.selectById(slip.getId()).getStatus()).isEqualTo("PRINTED");
        List<CashAuditLog> audits = ledgerAudits(entry.getId());
        assertThat(audits).hasSize(1);
        CashAuditLog a = audits.get(0);
        assertThat(a.getAction()).isEqualTo("CANCEL");
        assertThat(a.getOperatorName()).isEqualTo("操作員甲");
        assertThat(a.getEntryDate()).isEqualTo(entry.getEntryDate());
        assertThat(a.getAmount()).isEqualByComparingTo(entry.getAmount());
        assertThat(a.getCreatedAt()).isNotNull();
        assertThat(a.getDetail()).contains("reason=客の申し出で金額違い").contains("inventoryRowsRemoved=1")
                .contains("slipId=" + slip.getId()).contains("method=CASH").contains("payable=none");
    }

    @Test
    @DisplayName("伝票指定の取消（以前は操作者 null）: 操作者が伝票監査にも cash_audit_log にも残る")
    void cancelBySlipRecordsOperator() {
        SlipDTO slip = ledgerSlip("CASH");
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());

        cash.cancelLedgerBySlipId(slip.getId(), "操作員乙", "二重に記入した");

        assertThat(ledgerMapper.findBySlipId(slip.getId())).isNull();
        assertThat(ledgerAudits(entry.getId())).singleElement().satisfies(a -> {
            assertThat(a.getOperatorName()).isEqualTo("操作員乙");
            assertThat(a.getDetail()).contains("reason=二重に記入した");
        });
        Integer slipAuditWithOperator = jdbc.queryForObject(
                "SELECT COUNT(*) FROM slip_audit_log WHERE slip_id = ? AND action = 'CANCEL_LEDGER' AND operator_name = ?",
                Integer.class, slip.getId(), "操作員乙");
        assertThat(slipAuditWithOperator).as("伝票側の監査にも「誰が」が残る").isEqualTo(1);
    }

    @Test
    @DisplayName("理由が空・空白だけ・201 字なら拒否し、何も変わらない（出納帳の行も監査も）")
    void blankOrTooLongReasonIsRejectedAndNothingChanges() {
        SlipDTO slip = ledgerSlip("CASH");
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());

        for (String bad : new String[] {null, "", "   ", "あ".repeat(201)}) {
            assertThatThrownBy(() -> cash.cancelLedgerEntry(entry.getId(), "操作員甲", bad))
                    .isInstanceOf(IllegalArgumentException.class);
            assertThatThrownBy(() -> cash.cancelLedgerBySlipId(slip.getId(), "操作員甲", bad))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        assertThat(ledgerMapper.selectById(entry.getId())).as("拒否したら行は残る").isNotNull();
        assertThat(ledgerAudits(entry.getId())).isEmpty();
        assertThat(slipMapper.selectById(slip.getId()).getStatus()).isEqualTo("LEDGER_CONFIRMED");
        // 200 字ちょうどは通る
        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "あ".repeat(200));
        assertThat(ledgerAudits(entry.getId())).hasSize(1);
    }

    @Test
    @DisplayName("月結: 買掛金の戻りが監査に出る（UNPAID->CANCELLED）。取り消し済みの行を二度目に取り消しても監査は増えない")
    void monthlyPayableOutcomeIsAudited() {
        SlipDTO slip = ledgerSlip("MONTHLY");
        CashLedgerEntry entry = ledgerMapper.findBySlipId(slip.getId());

        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "月結の誤記入");

        assertThat(ledgerAudits(entry.getId())).singleElement()
                .satisfies(a -> assertThat(a.getDetail()).contains("payable=UNPAID->CANCELLED").contains("method=MONTHLY"));
        // 二度押し（行はもう無い）: 黙って何もせず、監査も増えない
        cash.cancelLedgerEntry(entry.getId(), "操作員甲", "二度押し");
        assertThat(ledgerAudits(entry.getId())).hasSize(1);
    }

    @Test
    @DisplayName("結算の後の取消だけが summary.postCloseChanges に出る。結算前の取消・結算していない日は出ない")
    void postCloseChangesAreDerivedFromAuditTimes() {
        LocalDate day = TODAY;
        Map<String, Object> before = cash.getDailySummary(day);
        assertThat(before).as("結算前の日は出さない").doesNotContainKey("postCloseChanges");

        SlipDTO early = ledgerSlip("CASH");
        cash.cancelLedgerBySlipId(early.getId(), "操作員甲", "結算前の取消");

        // 結算（daily_cash_counts に closed_at を持つ行）を入れる。時刻は「いま」で、前の取消はすべてそれより前
        sleep(30);
        LocalDateTime closedAt = LocalDateTime.now();
        jdbc.update("INSERT INTO daily_cash_counts (count_date, counted_total, expected_total, difference, closed_by, closed_at) "
                + "VALUES (?, 0, 0, 0, 'テスト', ?)", day, closedAt);
        Map<String, Object> closedNoChange = cash.getDailySummary(day);
        assertThat(closedNoChange).as("結算前の取消は「結算後の変更」ではない").doesNotContainKey("postCloseChanges");

        // 結算の後に取消を 1 件
        sleep(30);
        SlipDTO late = ledgerSlip("CASH");
        cash.cancelLedgerBySlipId(late.getId(), "操作員乙", "結算後の取消");

        // 通常の「記入」(CONFIRM) の監査行は、結算の後に入っても「結算後の変更」に数えない
        auditMapper.insert(CashAuditLog.builder().entityType("LEDGER").entityId(999L).action("CONFIRM")
                .entryDate(day).amount(BigDecimal.TEN).detail("正常な記入").operatorName("操作員甲")
                .createdAt(LocalDateTime.now()).build());
        @SuppressWarnings("unchecked")
        Map<String, Object> post = (Map<String, Object>) cash.getDailySummary(day).get("postCloseChanges");
        assertThat(post).isNotNull();
        assertThat(((Number) post.get("count")).longValue()).isEqualTo(1L);
        assertThat(post.get("lastAt")).isNotNull();
        // 保存済みの結算（expected_total）は動かさない
        assertThat(jdbc.queryForObject("SELECT expected_total FROM daily_cash_counts WHERE count_date = ?",
                BigDecimal.class, day)).isEqualByComparingTo("0");
    }

    private static void sleep(long ms) {
        try { Thread.sleep(ms); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }
}
