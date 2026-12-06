package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.CashLedgerEntry;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.InventoryTransaction;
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
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import com.scrapmetalrecycling.support.SharedPostgresContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出納帳の外す/補記入を繰り返しても、在庫台帳（inventory_transactions）が
 * 出納帳と厳密に一致し続けることを実 DB で固定する（設計 §5-C）。
 *
 * <p>既存の単体テストは InventoryService をモックしているため、
 * {@code reverseInboundByLedgerEntry} が実際に正しい行だけを消しているかは
 * 一度も検証されていなかった。ここではモックを使わず、本物の PostgreSQL に対して
 * 「記帳 → 在庫に行が立つ → 取消 → 在庫の行が消える → 再記帳 → 在庫に行が戻る」
 * を実行し、件数・重量を毎回突き合わせる。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 出納帳の外す/補記入と在庫台帳の一致（実 DB）")
class LedgerInventoryReversalRoundTripIntegrationTest {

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
    @Autowired CustomerMapper customerMapper;
    @Autowired SlipMapper slipMapper;
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired InventoryTransactionMapper inventoryTransactionMapper;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate TODAY = LocalDate.now();

    private Customer newCustomer() {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("往復テスト" + n);
        c.setPlateNo(String.format("%04d", 2000 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    /** 2品目・正味重量 80kg + 40kg の伝票 */
    private CreateSlipRequest slipRequest(Customer customer) {
        CreateSlipRequest.CreateSlipItemRequest item1 = new CreateSlipRequest.CreateSlipItemRequest();
        item1.setProductName("往復テスト鉄");
        item1.setGrossWeight(new BigDecimal("80"));
        item1.setEmptyWeight(BigDecimal.ZERO);
        item1.setDustRate(BigDecimal.ZERO);
        item1.setUnitPrice(new BigDecimal("20"));

        CreateSlipRequest.CreateSlipItemRequest item2 = new CreateSlipRequest.CreateSlipItemRequest();
        item2.setProductName("往復テスト銅");
        item2.setGrossWeight(new BigDecimal("40"));
        item2.setEmptyWeight(BigDecimal.ZERO);
        item2.setDustRate(BigDecimal.ZERO);
        item2.setUnitPrice(new BigDecimal("500"));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("往復テスト操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(item1, item2));
        return req;
    }

    @Test
    @DisplayName("記帳→取消→再記帳の1周で在庫台帳の件数・重量が出納帳と一致し続ける")
    void inventoryTracksLedgerThroughRemoveAndReAdd() {
        Customer customer = newCustomer();
        SlipDTO created = slipService.create(slipRequest(customer));
        slipService.markAsPrinted(created.getId(), "CASH");

        // --- 1周目: 記帳 → 在庫に2品目ぶんINBOUNDが立つ
        slipService.confirmLedgerEntry(created.getSlipNo());
        CashLedgerEntry entry1 = ledgerMapper.findBySlipId(created.getId());
        assertThat(entry1).as("記帳直後は出納帳に1行").isNotNull();

        List<InventoryTransaction> afterConfirm =
                inventoryTransactionMapper.findByLedgerEntryId(entry1.getId());
        assertThat(afterConfirm)
                .as("品目2つぶんのINBOUNDが立つこと")
                .hasSize(2);
        BigDecimal totalAfterConfirm = afterConfirm.stream()
                .map(InventoryTransaction::getWeight).reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(totalAfterConfirm)
                .as("在庫台帳の合計重量 = 伝票の正味重量合計(80+40)")
                .isEqualByComparingTo("120");

        // --- 取消（外す）→ 在庫台帳から同じ行が消える
        cashManagementService.cancelLedgerBySlipId(created.getId());
        assertThat(ledgerMapper.findBySlipId(created.getId()))
                .as("取消後は出納帳から消える").isNull();
        assertThat(inventoryTransactionMapper.findByLedgerEntryId(entry1.getId()))
                .as("同じ ledgerEntryId の在庫行が0件になること（物理削除の実体確認）")
                .isEmpty();

        // --- 2周目: 補記入（再記帳）→ 在庫が新しい行として戻る
        slipService.confirmLedgerEntry(created.getSlipNo());
        CashLedgerEntry entry2 = ledgerMapper.findBySlipId(created.getId());
        assertThat(entry2.getId())
                .as("再記帳は新しい出納帳行を作る（IDは変わる）")
                .isNotEqualTo(entry1.getId());

        List<InventoryTransaction> afterReConfirm =
                inventoryTransactionMapper.findByLedgerEntryId(entry2.getId());
        assertThat(afterReConfirm).as("再記帳でも品目2つぶん戻ること").hasSize(2);
        BigDecimal totalAfterReConfirm = afterReConfirm.stream()
                .map(InventoryTransaction::getWeight).reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(totalAfterReConfirm)
                .as("往復しても在庫の合計重量は変わらない")
                .isEqualByComparingTo(totalAfterConfirm);

        // --- 古い ledgerEntryId の在庫行は永久に0件のまま（幽霊行が残らない）
        assertThat(inventoryTransactionMapper.findByLedgerEntryId(entry1.getId()))
                .as("取消済みの旧 ledgerEntryId が再記帳後も復活しないこと")
                .isEmpty();
    }
}
