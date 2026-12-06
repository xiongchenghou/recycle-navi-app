package com.scrapmetalrecycling.integration;

import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CashLedgerEntryMapper;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.service.CashManagementService;
import com.scrapmetalrecycling.service.SlipService;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import org.junit.jupiter.api.BeforeEach;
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
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 出納帳の統計区（第二批 Step7）が守るべき口径を、本物の PostgreSQL 15 で固定する。
 *
 * <h2>この計画で最も事故りやすい箇所</h2>
 * <p>既存の {@link SlipItemMapper#aggregateByProduct} は
 * {@code status NOT IN ('VOID','SAVED')} — これは<b>印刷済み・未記入(PRINTED)を含む</b>。
 * 出納帳の統計区がこれを流用すると、式の帯（理論残高）や
 * {@link CashLedgerEntryMapper#sumByDateRange} と合計が食い違う
 * （プロジェクトの実績: 過去に「毎月差2000万」の事故が既存アグリゲートの
 * 流用で起きている）。ここでは 5 種の伝票を同じ日に播種し、
 * {@link CashManagementService#getLedgerProductSummary} /
 * {@link CashManagementService#getLedgerDailyTotals} /
 * {@link CashLedgerEntryMapper#sumByDateRange} の3者が一致すること、
 * かつ<b>既存の PRINTED 込みアグリゲートとは意図的に一致しない</b>ことを固定する。</p>
 *
 * <h2>5枚の意味</h2>
 * <pre>
 *   A: CASH   ・記帳済み   → 対象（現金口径）
 *   B: MONTHLY・記帳済み   → 対象（非現金口径だが出納帳には載る）
 *   C: 印刷済み・未記入    → 除外（統計区の対象外。既存アグリゲートは誤って含む）
 *   D: 下書き（未印刷）    → 除外
 *   E: CASH記帳済み→作廃  → 除外（batchVoid が cancelLedgerBySlipId を先に呼ぶため、
 *                            出納帳の行は物理削除される — 「行がある＝記帳済み」の前提）
 * </pre>
 *
 * <p>Docker が無い環境では丸ごとスキップされる（{@code disabledWithoutDocker}）。</p>
 */
@Testcontainers(disabledWithoutDocker = true)
@SpringBootTest(properties = {
        "app.auth.jwt-secret=integration-test-only-dummy-secret-do-not-use-in-production",
})
@DisplayName("統合: 出納帳の統計区は記帳済みのみを見る（印刷済み未記入・下書き・作廃は含まない）")
class LedgerScopeReconciliationIntegrationTest {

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
    @Autowired CashLedgerEntryMapper ledgerMapper;
    @Autowired SlipItemMapper slipItemMapper;
    @Autowired SlipMapper slipMapper;

    private static final AtomicInteger SEQ = new AtomicInteger(0);
    /**
     * このテストの営業日。<b>テストごとに</b>開始時点の JST で決める。
     *
     * <p>以前はクラス読み込み時の {@code static final LocalDate.now()} だった。
     * Web の {@code SlipService.create} は依頼の日付を見ず取引日を「いま（JST）」にするので、
     * クラスが 23:59 に読まれてテストが 00:00 を跨ぐと、伝票と出納帳は翌日に立ち、
     * 断言は前日を見て空振りした（2026-10-21 23:59:27 開始の main CI で 2 本とも赤）。
     * そこで日付はテストの始めに 1 回だけ決め、作った伝票の取引日もその日へ揃える
     * （{@link #createOnBusinessDay}）。</p>
     */
    private LocalDate TODAY;

    @BeforeEach
    void pinBusinessDay() {
        TODAY = JstBusinessDate.today();
    }

    /**
     * 伝票を作り、取引日をこのテストの営業日へ揃える。
     *
     * <p>作成の途中で日付を跨いでも、出納帳の記帳日（{@code slip.transaction_date} 由来）と
     * 品目集計の窓（同じ列）が {@link #TODAY} から外れないようにするため。
     * 跨がなかったとき（ほぼ全回）は何も書き換えない。</p>
     */
    private SlipDTO createOnBusinessDay(CreateSlipRequest req) {
        SlipDTO created = slipService.create(req);
        com.scrapmetalrecycling.entity.Slip raw = slipMapper.selectById(created.getId());
        if (!TODAY.equals(raw.getTransactionDate().toLocalDate())) {
            slipMapper.update(null, new UpdateWrapper<com.scrapmetalrecycling.entity.Slip>()
                    .eq("id", created.getId())
                    .set("transaction_date", TODAY.atTime(12, 0)));
        }
        return created;
    }

    private Customer newCustomer(String label, String defaultPaymentMethod) {
        int n = SEQ.incrementAndGet();
        Customer c = new Customer();
        c.setName("口径検証" + label + n);
        c.setPlateNo(String.format("%04d", 2000 + n));
        c.setDefaultPaymentMethod(defaultPaymentMethod);
        customerMapper.insert(c);
        return c;
    }

    /** 正味100kg・指定単価の1品目伝票。金額は floor(100 × unitPrice) = unitPrice×100 になる */
    private CreateSlipRequest slipRequest(Customer customer, String productName, int unitPrice, String paymentMethod) {
        CreateSlipRequest.CreateSlipItemRequest item = new CreateSlipRequest.CreateSlipItemRequest();
        item.setProductName(productName);
        item.setGrossWeight(new BigDecimal("100"));
        item.setEmptyWeight(BigDecimal.ZERO);
        item.setDustRate(BigDecimal.ZERO);
        item.setUnitPrice(new BigDecimal(unitPrice));

        CreateSlipRequest req = new CreateSlipRequest();
        req.setTransactionDate(TODAY.toString());
        req.setCustomerId(customer.getId());
        req.setCustomerName(customer.getName());
        req.setPlateNo(customer.getPlateNo());
        req.setOperatorName("口径検証操作員");
        req.setSlipType("PURCHASE");
        req.setPaymentMethod(paymentMethod);
        req.setItems(List.of(item));
        return req;
    }

    @Test
    @DisplayName("品目別・日別合計・sumByDateRangeの3者は一致し、既存のPRINTED込みアグリゲートとは一致しない")
    void reconcilesAcrossTheThreeAggregatesAndDivergesFromLegacyAggregate() {
        // --- A: CASH・記帳済み（単価25 → 2500円）
        Customer custA = newCustomer("A", "CASH");
        SlipDTO a = createOnBusinessDay(slipRequest(custA, "口径検証鉄A", 25, "CASH"));
        slipService.markAsPrinted(a.getId(), "CASH");
        slipService.confirmLedgerEntry(a.getSlipNo());

        // --- B: MONTHLY・記帳済み（単価30 → 3000円）。非現金だが出納帳には載る
        Customer custB = newCustomer("B", "MONTHLY");
        SlipDTO b = createOnBusinessDay(slipRequest(custB, "口径検証鉄B", 30, "MONTHLY"));
        slipService.markAsPrinted(b.getId(), "MONTHLY");
        slipService.confirmLedgerEntry(b.getSlipNo());

        // --- C: 印刷済み・未記入（単価40 → 4000円）。confirmLedgerEntry を呼ばない
        Customer custC = newCustomer("C", "CASH");
        SlipDTO c = createOnBusinessDay(slipRequest(custC, "口径検証鉄C", 40, "CASH"));
        slipService.markAsPrinted(c.getId(), "CASH");

        // --- D: 下書き（単価50 → 5000円）。印刷すらしない
        Customer custD = newCustomer("D", "CASH");
        createOnBusinessDay(slipRequest(custD, "口径検証鉄D", 50, "CASH"));

        // --- E: CASH・記帳済み→作廃（単価60 → 6000円）
        Customer custE = newCustomer("E", "CASH");
        SlipDTO e = createOnBusinessDay(slipRequest(custE, "口径検証鉄E", 60, "CASH"));
        slipService.markAsPrinted(e.getId(), "CASH");
        slipService.confirmLedgerEntry(e.getSlipNo());
        assertThat(ledgerMapper.existsBySlipId(e.getId()))
                .as("前提: Eは作廃前に出納帳へ1行立っていること")
                .isTrue();
        slipService.batchVoid(List.of(e.getId()), "口径検証のための作廃", "口径検証操作員");
        assertThat(ledgerMapper.existsBySlipId(e.getId()))
                .as("作廃で出納帳の行が物理削除されること（batchVoidがcancelLedgerBySlipIdを先に呼ぶ前提）")
                .isFalse();

        BigDecimal expectedTotal = new BigDecimal("5500"); // A(2500) + B(3000)

        // ---------- ① 品目別集計（新API） ----------
        List<LedgerAnalyticsDTO.ProductSummaryRow> productSummary =
                cashManagementService.getLedgerProductSummary(TODAY, TODAY);
        Map<String, LedgerAnalyticsDTO.ProductSummaryRow> byName = new java.util.HashMap<>();
        for (LedgerAnalyticsDTO.ProductSummaryRow row : productSummary) {
            byName.put(row.getProductName(), row);
        }
        assertThat(byName).as("A・Bの品目は結果に含まれる")
                .containsKeys("口径検証鉄A", "口径検証鉄B");
        assertThat(byName)
                .as("C（印刷済み未記入）・D（下書き）・E（作廃）の品目は結果に含まれない")
                .doesNotContainKeys("口径検証鉄C", "口径検証鉄D", "口径検証鉄E");
        assertThat(byName.get("口径検証鉄A").getTotalAmount()).isEqualByComparingTo("2500");
        assertThat(byName.get("口径検証鉄B").getTotalAmount()).isEqualByComparingTo("3000");

        BigDecimal productSummaryTotal = productSummary.stream()
                .filter(r -> r.getProductName().startsWith("口径検証鉄"))
                .map(LedgerAnalyticsDTO.ProductSummaryRow::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(productSummaryTotal)
                .as("品目別集計の合計 = A + B のみ")
                .isEqualByComparingTo(expectedTotal);

        // ---------- ② 日別合計（新API） ----------
        List<LedgerAnalyticsDTO.DailyTotalRow> dailyTotals =
                cashManagementService.getLedgerDailyTotals(TODAY, TODAY);
        assertThat(dailyTotals).as("今日1日ぶんの行が1つ").hasSize(1);
        LedgerAnalyticsDTO.DailyTotalRow todayTotal = dailyTotals.get(0);
        assertThat(todayTotal.getCashOut().add(todayTotal.getNonCashOut()))
                .as("日別合計の現金+非現金 = 品目別集計の合計と一致（同じ口径）")
                .isEqualByComparingTo(productSummaryTotal);

        // ---------- ③ 既存の sumByDateRange（式の帯と同じ口径） ----------
        BigDecimal existingSum = ledgerMapper.sumByDateRange(TODAY, TODAY);
        assertThat(existingSum)
                .as("既存の理論残高計算(sumByDateRange)とも一致する — これが本来の錨")
                .isEqualByComparingTo(productSummaryTotal);

        // ---------- ④ 既存の PRINTED 込みアグリゲートとは意図的に不一致 ----------
        LocalDateTime dayStart = TODAY.atStartOfDay();
        LocalDateTime dayEnd = TODAY.plusDays(1).atStartOfDay();
        List<Map<String, Object>> legacyRows = slipItemMapper.aggregateByProduct(dayStart, dayEnd);
        BigDecimal legacyTotal = legacyRows.stream()
                .filter(row -> String.valueOf(row.get("product_name")).startsWith("口径検証鉄"))
                .map(row -> new BigDecimal(row.get("total_amount").toString()))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        assertThat(legacyTotal)
                .as("既存アグリゲートはCの4000円を誤って含むので、新集計より4000円多い")
                .isEqualByComparingTo(productSummaryTotal.add(new BigDecimal("4000")));
        assertThat(legacyTotal)
                .as("★2つの口径は同じであってはならない — 将来誰かが『統一』したらここで気づく")
                .isNotEqualByComparingTo(productSummaryTotal);
    }

    /**
     * 🔴 本番で「売りが出納帳に並んでいた」形を再現し、読み側の口径がそれを締め出すことを固定する。
     *
     * <h2>再現の仕方</h2>
     * <p>記帳の SALE ガードは<b>書き込み時</b>にしか働かないので、正規の経路では作れない。
     * だから仕入として記帳したあと {@code slip_type} だけを直接 SALE へ書き換える ——
     * これは {@code SlipService.updateExistingFromVba} が V19 のフラグを見て
     * 実際にやっていたことそのもの（その穴は同じ変更で塞いだが、既に出来た行は残っている）。</p>
     *
     * <h2>絶対値ではなく差分で見る理由</h2>
     * <p>このクラスは {@code @Transactional} を持たず、同じ日に別のテストが伝票を播く。
     * 合計の絶対値で断言すると実行順で壊れるので、<b>反転の前後の差</b>だけを見る。</p>
     */
    @Test
    @DisplayName("売りへ反転した残骸は一覧・理論残高・統計から消え、しかし取り消しと要確認には残る")
    void saleResidueIsScopedOutButStillRepairable() {
        Customer cust = newCustomer("F", "CASH");
        SlipDTO f = createOnBusinessDay(slipRequest(cust, "残骸検証銅F", 70, "CASH"));
        slipService.markAsPrinted(f.getId(), "CASH");
        slipService.confirmLedgerEntry(f.getSlipNo());

        BigDecimal amount = new BigDecimal("7000"); // 100kg × 70円
        BigDecimal cashBefore = ledgerMapper.sumCashByDate(TODAY);
        BigDecimal allBefore = ledgerMapper.sumByDateRange(TODAY, TODAY);
        BigDecimal dailyBefore = dailyTotal();
        assertThat(entryCountFor(f.getId())).as("前提: Fは出納帳に1行立っている").isEqualTo(1);

        // --- VBA の再 push が区分だけを反転させた世界（出納帳の行はそのまま残る）
        com.scrapmetalrecycling.entity.Slip raw = slipMapper.selectById(f.getId());
        raw.setSlipType("SALE");
        slipMapper.updateById(raw);

        // ---------- 読み側から消えている ----------
        assertThat(entryCountFor(f.getId()))
                .as("一覧に売りが出ていた —— 大王が /ledger?ym=2026-08 で見たのがこれ")
                .isZero();
        assertThat(ledgerMapper.sumCashByDate(TODAY))
                .as("★理論残高。ここが直らないと『表に無いのに残高が合わない』というより悪い状態になる")
                .isEqualByComparingTo(cashBefore.subtract(amount));
        assertThat(ledgerMapper.sumByDateRange(TODAY, TODAY))
                .isEqualByComparingTo(allBefore.subtract(amount));
        assertThat(dailyTotal())
                .as("統計区の日別合計も同じ口径でなければ、式の帯と食い違う")
                .isEqualByComparingTo(dailyBefore.subtract(amount));
        assertThat(cashManagementService.getLedgerProductSummary(TODAY, TODAY))
                .extracting(LedgerAnalyticsDTO.ProductSummaryRow::getProductName)
                .doesNotContain("残骸検証銅F");

        // ---------- しかし後始末の経路には残っている ----------
        assertThat(ledgerMapper.existsBySlipId(f.getId()))
                .as("冪等キーを絞ると、残骸の上にもう1本記帳できてしまう")
                .isTrue();
        assertThat(ledgerMapper.findBySlipId(f.getId()))
                .as("ここを絞ると cancelLedgerBySlipId が残骸に届かなくなる")
                .isNotNull();

        // ---------- 要確認の窓に出る（消した行を人へ返す） ----------
        assertThat(cashManagementService.getLedgerMisfiled(TODAY, TODAY))
                .filteredOn(r -> r.getSlipId().equals(f.getId()))
                .singleElement()
                .satisfies(r -> assertThat(r.getReason())
                        .isEqualTo(CashManagementService.MISFILED_SALE_IN_LEDGER));

        // ---------- 1手の訂正で片付く ----------
        slipService.reclassifyLedgeredSlipAsSale(f.getId(), null, "口径検証操作員");

        assertThat(ledgerMapper.existsBySlipId(f.getId()))
                .as("出納帳の行は物理削除される")
                .isFalse();
        com.scrapmetalrecycling.entity.Slip repaired = slipMapper.selectById(f.getId());
        assertThat(repaired.getStatus()).isEqualTo("PRINTED");
        assertThat(repaired.getSlipType()).isEqualTo("SALE");
        assertThat(repaired.getSaleConfirmedAt())
                .as("これが NULL のままだと ShipmentMapper.NOT_FROM_DRAFT_SLIP が弾き、売掛金に永久に現れない")
                .isNotNull();
        assertThat(cashManagementService.getLedgerMisfiled(TODAY, TODAY))
                .as("片付いた行は要確認から消える")
                .filteredOn(r -> r.getSlipId().equals(f.getId()))
                .isEmpty();
    }

    /** 出納帳の一覧に、その伝票の行が何本見えているか */
    private long entryCountFor(Long slipId) {
        return cashManagementService.getLedgerEntriesByRange(TODAY, TODAY).stream()
                .filter(e -> slipId.equals(e.getSlipId()))
                .count();
    }

    /** 統計区の日別合計（現金＋非現金）。行が無い日は 0 */
    private BigDecimal dailyTotal() {
        return cashManagementService.getLedgerDailyTotals(TODAY, TODAY).stream()
                .map(r -> r.getCashOut().add(r.getNonCashOut()))
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
