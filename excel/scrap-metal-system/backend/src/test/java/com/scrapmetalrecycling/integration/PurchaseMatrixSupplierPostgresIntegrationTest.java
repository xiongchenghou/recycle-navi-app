package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.PurchaseMatrixDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.PurchaseMatrixService;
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
 * 仕入記録の新しい集計SQL（第2便 ⑧⑨）を<b>本物の PostgreSQL 15 で走らせる</b>。
 *
 * <h2>なぜユニットテストでは足りないのか</h2>
 * <p>{@code MapperSqlScopeTest} は SQL を<b>文字列としてしか見ない</b>（リフレクションで
 * {@code @Select} の中身を読むだけで、実行はしない）。つまり</p>
 * <ul>
 *   <li>外側と内側で {@code slips} の別名が衝突して {@code column reference "amount" is ambiguous}</li>
 *   <li>{@code FILTER (WHERE ...)} の書き間違い</li>
 *   <li>{@code GROUP BY} に入れ忘れた列</li>
 * </ul>
 * <p>これらは<b>全ユニットテストが緑のまま本番で 500</b> になる。ここはその隙間を埋める。</p>
 *
 * <h2>2明細1枚の伝票が要点</h2>
 * <p>{@code cash_ledger_entries.amount} は<b>伝票合計</b>なので、{@code slip_items} を
 * JOIN したあとに {@code SUM(cle.amount)} と書くと<b>品目数だけ倍</b>になる。
 * 桁が飛ぶわけではなく「それらしい」数字になるので目視では気づけず、
 * <b>この形の播種でしか検出できない</b>。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 仕入先別・分類の集計SQLが実DBで走り、伝票合計が明細で水増しされない")
class PurchaseMatrixSupplierPostgresIntegrationTest {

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
    @Autowired PurchaseMatrixService purchaseMatrixService;
    @Autowired CustomerMapper customerMapper;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    private static final LocalDate TODAY = LocalDate.now();

    private Customer newCustomer(String label) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("仕入先検証" + label + n);
        c.setPlateNo(String.format("%04d", 3000 + n));
        c.setDefaultPaymentMethod("CASH");
        customerMapper.insert(c);
        return c;
    }

    private CreateSlipRequest.CreateSlipItemRequest item(String productName, String weight, int unitPrice) {
        CreateSlipRequest.CreateSlipItemRequest it = new CreateSlipRequest.CreateSlipItemRequest();
        it.setProductName(productName);
        it.setGrossWeight(new BigDecimal(weight));
        it.setEmptyWeight(BigDecimal.ZERO);
        it.setDustRate(BigDecimal.ZERO);
        it.setUnitPrice(new BigDecimal(unitPrice));
        return it;
    }

    /** 明細を好きな数だけ積んだ伝票を作り、出納帳へ記入まで済ませる */
    private void seedRecordedSlip(Customer customer, CreateSlipRequest.CreateSlipItemRequest... items) {
        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("仕入先検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod("CASH");
        req.setItems(List.of(items));

        com.scrapmetalrecycling.dto.SlipDTO slip = slipService.create(req);
        slipService.markAsPrinted(slip.getId(), "CASH");
        slipService.confirmLedgerEntry(slip.getSlipNo());
    }

    @Test
    @DisplayName("仕入先別: 2明細1枚の伝票でも金額は伝票合計のまま（SUM(cle.amount) なら倍になる）")
    void testMultiLineSlipDoesNotInflateSupplierAmount() {
        Customer c = newCustomer("多明細");
        // ¥30,000(100kg×300) + ¥20,000(200kg×100) = 伝票合計 ¥50,000 / 2明細
        seedRecordedSlip(c, item("検証鉄くず", "100", 300), item("検証雑品", "200", 100));

        List<PurchaseMatrixDTO.SupplierSummaryRow> rows =
                purchaseMatrixService.supplierSummary(TODAY, TODAY);
        PurchaseMatrixDTO.SupplierSummaryRow row = rows.stream()
                .filter(r -> c.getName().equals(r.getCustomerName()))
                .findFirst().orElseThrow();

        assertThat(row.getTotalAmount())
                .as("伝票合計は50,000。SUM(cle.amount)で書くと品目数だけ倍(100,000)になる")
                .isEqualByComparingTo("50000");
        assertThat(row.getSlipCount()).as("伝票枚数").isEqualTo(1);
        assertThat(row.getLineCount()).as("明細行数").isEqualTo(2);
        assertThat(row.getTotalWeight()).isEqualByComparingTo("300");
        // 50,000 / 300kg
        assertThat(row.getAvgUnitPrice()).isEqualByComparingTo("166.67");
        assertThat(row.isUnitPricePartial()).isFalse();
        assertThat(row.getLastEntryDate()).isEqualTo(TODAY);
    }

    @Test
    @DisplayName("仕入先別の合計 Σ == 升目の総計（同じ期間・同じ口径を別の切り口で見ているだけ）")
    void testSupplierTotalsReconcileWithMatrixGrand() {
        Customer a = newCustomer("突合A");
        Customer b = newCustomer("突合B");
        seedRecordedSlip(a, item("検証鉄くず", "100", 300));
        seedRecordedSlip(b, item("検証銅A", "10", 1500), item("検証雑品", "50", 120));

        BigDecimal supplierSum = purchaseMatrixService.supplierSummary(TODAY, TODAY).stream()
                .map(PurchaseMatrixDTO.SupplierSummaryRow::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal matrixGrand = purchaseMatrixService
                .buildMatrix(TODAY, TODAY, "day").getGrand().getTotalAmount();

        assertThat(supplierSum)
                .as("片方だけ product_name IS NOT NULL を落とすとここがズレる")
                .isEqualByComparingTo(matrixGrand);
    }

    @Test
    @DisplayName("分類の対応表SQLが実DBで走り、カテゴリ合計 Σ == 総計になる")
    void testCategoryTotalsRunAndReconcile() {
        Customer c = newCustomer("分類");
        seedRecordedSlip(c, item("検証鉄くず", "100", 300), item("検証銅A", "10", 1500));

        PurchaseMatrixDTO.MatrixResponse res = purchaseMatrixService.buildMatrix(TODAY, TODAY, "day");

        assertThat(res.getCategoryTotals()).as("対応表SQLが1行も返さなければ空になる").isNotEmpty();
        BigDecimal sum = res.getCategoryTotals().stream()
                .map(PurchaseMatrixDTO.CategoryTotal::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(sum).isEqualByComparingTo(res.getGrand().getTotalAmount());
    }

    @Test
    @DisplayName("二重計上の窓が実DBで走る（判定は出納帳側へ委譲している）")
    void testMisfiledWarningRunsAgainstRealDb() {
        PurchaseMatrixDTO.MisfiledWarning w = purchaseMatrixService.misfiledWarning(TODAY, TODAY);
        assertThat(w).isNotNull();
        assertThat(w.getIncludedCount() + w.getExcludedCount())
                .as("行数と件数の合計は一致する")
                .isEqualTo(w.getRows().size());
    }
}
