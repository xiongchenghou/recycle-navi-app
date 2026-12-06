package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.PurchaseMatrixDTO;
import com.scrapmetalrecycling.mapper.PurchaseMatrixMapper;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

@ExtendWith(MockitoExtension.class)
@DisplayName("PurchaseMatrixService: バケット境界と前期比")
class PurchaseMatrixServiceTest {

    private final PurchaseMatrixService service = new PurchaseMatrixService(null, null);

    @Mock
    private PurchaseMatrixMapper mapper;

    /**
     * 二重計上の判定を借りる先（{@code misfiledWarning} が呼ぶ）。
     * ⚠️ モックし忘れると {@code @InjectMocks} が黙って null を入れるので、
     * 意味の分かる失敗ではなく NPE になる。
     */
    @Mock
    private CashManagementService cashManagementService;

    @InjectMocks
    private PurchaseMatrixService serviceWithMapper;

    @Test
    @DisplayName("不正な granularity は拒否される")
    void testInvalidGranularityRejected() {
        assertThatThrownBy(() ->
                service.buildMatrix(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 10), "quarter"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("day/week/month/year");
    }

    @ParameterizedTest
    @CsvSource({
            "2026-08-23,day,2026-08-23,2026-08-23",
            "2026-08-19,week,2026-08-17,2026-08-23",   // 月曜始まり(ISO)
            "2026-08-23,month,2026-08-01,2026-08-31",
            "2026-08-23,year,2026-01-01,2026-12-31",
    })
    @DisplayName("バケット境界: 粒度ごとにその日を含む期間の開始/終了へ丸める")
    void testBucketBounds(String date, String granularity, String expectStart, String expectEnd) {
        LocalDate[] bounds = service.bucketBounds(LocalDate.parse(date), granularity);
        assertThat(bounds[0]).isEqualTo(LocalDate.parse(expectStart));
        assertThat(bounds[1]).isEqualTo(LocalDate.parse(expectEnd));
    }

    @Test
    @DisplayName("前期比: 直前の同じ長さの期間と比較。前期が0なら null")
    void testPrevPeriodDelta() {
        assertThat(PurchaseMatrixService.prevPeriodDeltaPct(
                new java.math.BigDecimal("120"), new java.math.BigDecimal("100")))
                .isEqualByComparingTo("20.00");
        assertThat(PurchaseMatrixService.prevPeriodDeltaPct(
                new java.math.BigDecimal("100"), java.math.BigDecimal.ZERO))
                .isNull();
    }

    @Test
    @DisplayName("buildMatrix: 同じ(bucket, product)がunit違いで複数行返っても加算合成され、混在時は平均単価がnullになる")
    void testBuildMatrixMergesCellsAcrossUnitsAndNullsAvgUnitPriceWhenMixed() {
        String bucket = "2026-08-01";
        String product = "テストタイヤ";

        // findMatrixRows は bucket, product_name, unit の3キーでGROUP BYするため、
        // 同じ (bucket, product) が unit 違い(kg / 本)で2行返るケースを再現する。
        Map<String, Object> kgRow = new LinkedHashMap<>();
        kgRow.put("bucket", bucket);
        kgRow.put("product_name", product);
        kgRow.put("unit", "kg");
        kgRow.put("line_count", 2);
        kgRow.put("total_weight", new BigDecimal("10.0"));
        kgRow.put("total_amount", new BigDecimal("1000"));

        Map<String, Object> honRow = new LinkedHashMap<>();
        honRow.put("bucket", bucket);
        honRow.put("product_name", product);
        honRow.put("unit", "本");
        honRow.put("line_count", 3);
        honRow.put("total_weight", new BigDecimal("5.0"));
        honRow.put("total_amount", new BigDecimal("500"));

        List<Map<String, Object>> mixedUnitRows = List.of(kgRow, honRow);

        // buildMatrix は findMatrixRows を2回呼ぶ(当該期間 → 前期比較用)。
        // 前期比較は本テストのアサーション対象外なので空を返す。
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(mixedUnitRows, List.of());

        PurchaseMatrixDTO.MatrixResponse response =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 1), "day");

        // 1) Row 集計が上書きではなく加算されている(2行分の合計)
        assertThat(response.getRows()).hasSize(1);
        PurchaseMatrixDTO.Row row = response.getRows().get(0);
        assertThat(row.getTotalWeight()).isEqualByComparingTo("15.0");
        assertThat(row.getTotalAmount()).isEqualByComparingTo("1500");
        assertThat(row.getTotalCount()).isEqualTo(5);

        // 2) unit が混在した品目は avgUnitPrice が null になる(物理的に無意味な平均を出さない)
        assertThat(response.getProductTotals()).hasSize(1);
        PurchaseMatrixDTO.ProductTotal productTotal = response.getProductTotals().get(0);
        assertThat(productTotal.getProductName()).isEqualTo(product);
        assertThat(productTotal.getTotalWeight()).isEqualByComparingTo("15.0");
        assertThat(productTotal.getTotalAmount()).isEqualByComparingTo("1500");
        assertThat(productTotal.getAvgUnitPrice()).isNull();
    }

    @Test
    @DisplayName("coverage: 未記入伝票が0件なら missingDays=0(仕入が無い日を異常扱いしない — 旧findCoveredDayCountの誤検知の修正)")
    void testCoverageWithNoPendingSlipsHasZeroMissingDays() {
        when(mapper.findPendingPurchasesInRange(any(LocalDate.class), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        PurchaseMatrixDTO.Coverage coverage =
                serviceWithMapper.coverage(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 5));

        assertThat(coverage.getTotalDays()).isEqualTo(5);
        assertThat(coverage.getMissingDays()).isEqualTo(0);
        assertThat(coverage.getCoveredDays()).isEqualTo(5);
        assertThat(coverage.getPendingCount()).isEqualTo(0);
        assertThat(coverage.getPendingAmount()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(coverage.getPendingSlips()).isEmpty();
    }

    @Test
    @DisplayName("coverage: 同日の複数未記入伝票は missingDays を1日としてのみ数え、pendingCountは件数のまま")
    void testCoverageCountsDistinctDaysNotSlipCount() {
        Map<String, Object> row1 = pendingRow(1L, 101, "顧客A", "1000",
                java.sql.Timestamp.valueOf("2026-08-02 09:00:00"));
        Map<String, Object> row2 = pendingRow(2L, 102, "顧客B", "2000",
                java.sql.Timestamp.valueOf("2026-08-02 15:00:00"));
        Map<String, Object> row3 = pendingRow(3L, 103, "顧客C", "3000",
                java.sql.Timestamp.valueOf("2026-08-03 10:00:00"));
        when(mapper.findPendingPurchasesInRange(any(LocalDate.class), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(row1, row2, row3));

        PurchaseMatrixDTO.Coverage coverage =
                serviceWithMapper.coverage(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 5));

        assertThat(coverage.getMissingDays()).isEqualTo(2); // 8/2 と 8/3 の2日
        assertThat(coverage.getCoveredDays()).isEqualTo(3); // 5日 - 2日
        assertThat(coverage.getPendingCount()).isEqualTo(3); // 件数は3件のまま
        assertThat(coverage.getPendingAmount()).isEqualByComparingTo("6000");
        assertThat(coverage.getPendingSlips()).hasSize(3);
        assertThat(coverage.getPendingSlips().get(0).getCustomerName()).isEqualTo("顧客A");
        assertThat(coverage.getPendingSlips().get(0).getSlipNo()).isEqualTo(101);
    }

    @Test
    @DisplayName("coverage: floorはapp.cash.pending-floor-dateの既定値(2026-04-01)をそのままマッパーへ渡す")
    void testCoveragePassesConfiguredFloorToMapper() {
        when(mapper.findPendingPurchasesInRange(any(LocalDate.class), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        serviceWithMapper.coverage(LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 5));

        verify(mapper).findPendingPurchasesInRange(
                LocalDate.of(2026, 4, 1), LocalDate.of(2026, 8, 1), LocalDate.of(2026, 8, 5));
    }

    // ───────── 単価メトリック(第2便 ⑩) ─────────

    /** findMatrixRows が返す1行 */
    private Map<String, Object> matrixRow(String bucket, String product, String unit,
                                          String weight, String amount, int count) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("bucket", bucket);
        row.put("product_name", product);
        row.put("unit", unit);
        row.put("line_count", count);
        row.put("total_weight", new BigDecimal(weight));
        row.put("total_amount", new BigDecimal(amount));
        return row;
    }

    @Test
    @DisplayName("単価は加重平均(SUM金額/SUM重量)であって単価の単純平均ではない")
    void testAvgUnitPriceIsWeightedNotArithmetic() {
        // 100kg で ¥1,000 (単価¥10) と 1kg で ¥1,000 (単価¥1,000)。
        // 加重平均 = 2000/101 = ¥19.80。単純平均なら ¥505 になるので、式を書き換えたら必ず赤くなる。
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(List.of(
                        matrixRow("2026-09-01", "鉄くず", "kg", "100", "1000", 1),
                        matrixRow("2026-09-02", "鉄くず", "kg", "1", "1000", 1)
                ), List.of());

        PurchaseMatrixDTO.MatrixResponse res =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2), "day");

        assertThat(res.getProductTotals().get(0).getAvgUnitPrice()).isEqualByComparingTo("19.80");
        assertThat(res.getGrand().getAvgUnitPrice()).isEqualByComparingTo("19.80");
    }

    @Test
    @DisplayName("単価: 升目ごとにも入る。単位がkgでない品目は升目・品目・行のどこにも単価を出さない")
    void testUnitPricePerCellAndNonKgExcluded() {
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(List.of(
                        matrixRow("2026-09-01", "鉄くず", "kg", "100", "4600", 2),
                        matrixRow("2026-09-01", "タイヤ", "本", "5", "2500", 1)
                ), List.of());

        PurchaseMatrixDTO.MatrixResponse res =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 1), "day");

        PurchaseMatrixDTO.Row row = res.getRows().get(0);
        assertThat(row.getCells().get("鉄くず").getAvgUnitPrice()).isEqualByComparingTo("46.00");
        assertThat(row.getCells().get("タイヤ").getAvgUnitPrice())
                .as("本で数える品目に円/kg を出してはいけない").isNull();
        // 行の単価は kg 品目だけ = 4600/100。タイヤの金額も重量も分子分母の両方から外れる
        assertThat(row.getAvgUnitPrice()).isEqualByComparingTo("46.00");
    }

    @Test
    @DisplayName("単価: 同一品目に単位が混在したら升目レベルでも出さない(列見出しが¥/kgなのに一部が¥/本を防ぐ)")
    void testMixedUnitProductHasNoUnitPriceAnywhere() {
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(List.of(
                        matrixRow("2026-09-01", "テストタイヤ", "kg", "10", "1000", 1),
                        matrixRow("2026-09-01", "テストタイヤ", "本", "5", "500", 1)
                ), List.of());

        PurchaseMatrixDTO.MatrixResponse res =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 1), "day");

        assertThat(res.getProductTotals().get(0).getAvgUnitPrice()).isNull();
        assertThat(res.getProductTotals().get(0).isUnitPriceEligible()).isFalse();
        assertThat(res.getRows().get(0).getCells().get("テストタイヤ").getAvgUnitPrice()).isNull();
    }

    @Test
    @DisplayName("前期比: 数量が倍・単価据え置きなら 金額+100%・単価0%(単価表示のとき画面が嘘をつくのを止める)")
    void testUnitPriceDeltaDoesNotFollowAmountDelta() {
        // 当期: 200kg ¥9,200 (単価46) / 前期: 100kg ¥4,600 (単価46)
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(
                        List.of(matrixRow("2026-09-02", "鉄くず", "kg", "200", "9200", 2)),
                        List.of(matrixRow("2026-09-01", "鉄くず", "kg", "100", "4600", 1))
                );

        PurchaseMatrixDTO.MatrixResponse res =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 9, 2), LocalDate.of(2026, 9, 2), "day");

        PurchaseMatrixDTO.ProductTotal total = res.getProductTotals().get(0);
        assertThat(total.getPrevPeriodDeltaPct()).as("金額は倍").isEqualByComparingTo("100.00");
        assertThat(total.getPrevPeriodUnitPriceDeltaPct()).as("単価は動いていない").isEqualByComparingTo("0.00");
        assertThat(res.getGrand().getPrevPeriodUnitPriceDeltaPct()).isEqualByComparingTo("0.00");
    }

    // ───────── 品目分類の解決(第2便 ⑨) ─────────

    private Map<String, Object> categoryRow(String product, String category, String amount) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("product_name", product);
        row.put("category", category);
        row.put("total_amount", new BigDecimal(amount));
        return row;
    }

    @Test
    @DisplayName("分類解決: 実分類が1つでもあれば「未分類」に負けない(金額の9割が未分類でも)")
    void testUnclassifiedNeverWinsOverRealCategory() {
        // 未分類 900,000 / 銅類 1,000 でも 銅類 が勝つ。ここを単純多数決にすると
        // 古い品目がまとめて未分類へ落ち、分類機能そのものが無意味になる
        Set<String> conflicts = new java.util.HashSet<>();
        Map<String, String> resolved = PurchaseMatrixService.resolveCategories(List.of(
                categoryRow("銅A", "未分類", "900000"),
                categoryRow("銅A", "銅類", "1000")
        ), conflicts);

        assertThat(resolved.get("銅A")).isEqualTo("銅類");
        assertThat(conflicts).as("実分類は1つだけなので衝突ではない").isEmpty();
    }

    @Test
    @DisplayName("分類解決: 実分類が2つ以上なら金額最大を採り、衝突として印を付ける")
    void testTwoRealCategoriesPicksLargerAndFlagsConflict() {
        Set<String> conflicts = new java.util.HashSet<>();
        Map<String, String> resolved = PurchaseMatrixService.resolveCategories(List.of(
                categoryRow("雑線", "銅類", "50000"),
                categoryRow("雑線", "雑品", "80000")
        ), conflicts);

        assertThat(resolved.get("雑線")).isEqualTo("雑品");
        assertThat(conflicts).contains("雑線");
    }

    @Test
    @DisplayName("分類解決: 同額なら分類名の昇順(順序を実行ごとに揺らさない)")
    void testTieBreaksDeterministicallyByName() {
        Set<String> conflicts = new java.util.HashSet<>();
        Map<String, String> resolved = PurchaseMatrixService.resolveCategories(List.of(
                categoryRow("謎品", "銅類", "1000"),
                categoryRow("謎品", "アルミ類", "1000")
        ), conflicts);

        assertThat(resolved.get("謎品")).isEqualTo("アルミ類");
    }

    @Test
    @DisplayName("分類解決: 実分類が1つも無ければ「未分類」(推測して埋めない)")
    void testAllUnclassifiedStaysUnclassified() {
        Set<String> conflicts = new java.util.HashSet<>();
        Map<String, String> resolved = PurchaseMatrixService.resolveCategories(List.of(
                categoryRow("旧品目", "未分類", "5000")
        ), conflicts);

        assertThat(resolved.get("旧品目")).isEqualTo("未分類");
        assertThat(conflicts).isEmpty();
    }

    @Test
    @DisplayName("カテゴリ合計: Σ categoryTotals == grand(開いたら合計が合わない、を構造で防ぐ)")
    void testCategoryTotalsSumToGrand() {
        when(mapper.findMatrixRows(any(LocalDate.class), any(LocalDate.class), any(String.class)))
                .thenReturn(List.of(
                        matrixRow("2026-09-01", "鉄くず", "kg", "1000", "46000", 5),
                        matrixRow("2026-09-01", "銅A", "kg", "100", "179300", 2)
                ), List.of());
        when(mapper.findProductCategories(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(
                        categoryRow("鉄くず", "鉄類", "46000"),
                        categoryRow("銅A", "銅類", "179300")
                ));

        PurchaseMatrixDTO.MatrixResponse res =
                serviceWithMapper.buildMatrix(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 1), "day");

        BigDecimal sumAmount = res.getCategoryTotals().stream()
                .map(PurchaseMatrixDTO.CategoryTotal::getTotalAmount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal sumWeight = res.getCategoryTotals().stream()
                .map(PurchaseMatrixDTO.CategoryTotal::getTotalWeight)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        assertThat(sumAmount).isEqualByComparingTo(res.getGrand().getTotalAmount());
        assertThat(sumWeight).isEqualByComparingTo(res.getGrand().getTotalWeight());
        assertThat(res.getCategoryTotals()).extracting("category")
                .as("金額降順").containsExactly("銅類", "鉄類");
        assertThat(res.getCategoryTotals().get(0).getProducts()).containsExactly("銅A");
    }

    // ───────── 仕入先別(第2便 ⑧) ─────────

    private Map<String, Object> supplierRow(Long customerId, String name, boolean salesPartner,
                                             int slipCount, int lineCount, String weight, String amount,
                                             String kgWeight, String kgAmount, int nonKgLines) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("customer_id", customerId);
        row.put("customer_name", name);
        row.put("is_sales_partner", salesPartner);
        row.put("slip_count", slipCount);
        row.put("line_count", lineCount);
        row.put("total_weight", new BigDecimal(weight));
        row.put("total_amount", new BigDecimal(amount));
        row.put("kg_weight", new BigDecimal(kgWeight));
        row.put("kg_amount", new BigDecimal(kgAmount));
        row.put("non_kg_line_count", nonKgLines);
        row.put("last_entry_date", java.sql.Date.valueOf("2026-09-02"));
        return row;
    }

    @Test
    @DisplayName("仕入先別: 伝票枚数と明細行数を別々に返す(升目の「件」と食い違わせない)")
    void testSupplierSummaryKeepsSlipCountAndLineCountSeparate() {
        when(mapper.findSupplierSummary(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(supplierRow(7L, "西田金属", false, 3, 8, "1200", "55000", "1200", "55000", 0)));

        PurchaseMatrixDTO.SupplierSummaryRow row =
                serviceWithMapper.supplierSummary(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2)).get(0);

        assertThat(row.getSlipCount()).as("伝票枚数").isEqualTo(3);
        assertThat(row.getLineCount()).as("明細行数").isEqualTo(8);
        assertThat(row.getTotalAmount()).isEqualByComparingTo("55000");
        assertThat(row.getAvgUnitPrice()).isEqualByComparingTo("45.83"); // 55000/1200
        assertThat(row.isUnitPricePartial()).isFalse();
    }

    @Test
    @DisplayName("仕入先別: 非kg明細が混ざったら単価はkg分だけで出し、その旨を立てる")
    void testSupplierSummaryUnitPriceExcludesNonKgAndFlagsIt() {
        // 総額 60,000 のうち kg 明細は 1,000kg / 46,000。タイヤ2本 14,000 は単価から外す
        when(mapper.findSupplierSummary(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(supplierRow(9L, "湘南リサイクル", false, 2, 5, "1002", "60000", "1000", "46000", 2)));

        PurchaseMatrixDTO.SupplierSummaryRow row =
                serviceWithMapper.supplierSummary(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2)).get(0);

        assertThat(row.getAvgUnitPrice()).as("46000/1000。タイヤの金額も重量も入れない").isEqualByComparingTo("46.00");
        assertThat(row.isUnitPricePartial()).as("一部品目を除いたと画面に断らせる").isTrue();
        assertThat(row.getTotalAmount()).as("合計そのものはタイヤ込み").isEqualByComparingTo("60000");
    }

    @Test
    @DisplayName("仕入先別: 売り先フラグ付きは印を返す(売りは1枚が大きく金額順で上位に来る)")
    void testSupplierSummaryFlagsSalesPartner() {
        when(mapper.findSupplierSummary(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(supplierRow(3L, "富山繫商店", true, 1, 1, "5000", "9000000", "5000", "9000000", 0)));

        assertThat(serviceWithMapper.supplierSummary(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2)).get(0)
                .isSalesPartner()).isTrue();
    }

    @Test
    @DisplayName("仕入先別: 顧客マスタ未登録(customer_id=null)でも控え名の行として返す")
    void testSupplierSummaryKeepsUnlinkedCustomer() {
        when(mapper.findSupplierSummary(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(supplierRow(null, "田中", false, 1, 1, "10", "800", "10", "800", 0)));

        PurchaseMatrixDTO.SupplierSummaryRow row =
                serviceWithMapper.supplierSummary(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2)).get(0);
        assertThat(row.getCustomerId()).isNull();
        assertThat(row.getCustomerName()).isEqualTo("田中");
    }

    @Test
    @DisplayName("仕入先別: kg重量が0なら単価はnull(0円ではない)")
    void testSupplierSummaryNoUnitPriceWhenNoKgWeight() {
        when(mapper.findSupplierSummary(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(supplierRow(5L, "タイヤ専門", false, 1, 2, "0", "5000", "0", "0", 2)));

        assertThat(serviceWithMapper.supplierSummary(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2)).get(0)
                .getAvgUnitPrice()).isNull();
    }

    // ───────── 二重計上の警示(第2便 ⑫) ─────────

    private LedgerAnalyticsDTO.MisfiledRow misfiledRow(String reason, String amount) {
        return LedgerAnalyticsDTO.MisfiledRow.builder()
                .entryId(1L).slipId(1L).slipNo(100).customerName("西田金属")
                .amount(new BigDecimal(amount)).reason(reason).build();
    }

    @Test
    @DisplayName("二重計上: 「相手が売り先」はこの画面の数字に入り、「伝票が既に売り」は既に外れている — 混ぜない")
    void testMisfiledWarningSeparatesIncludedFromExcluded() {
        when(cashManagementService.getLedgerMisfiled(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(
                        misfiledRow(CashManagementService.MISFILED_SALES_PARTNER_AS_PURCHASE, "184000"),
                        misfiledRow(CashManagementService.MISFILED_SALES_PARTNER_AS_PURCHASE, "16000"),
                        misfiledRow(CashManagementService.MISFILED_SALE_IN_LEDGER, "282920")
                ));

        PurchaseMatrixDTO.MisfiledWarning w =
                serviceWithMapper.misfiledWarning(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2));

        assertThat(w.getIncludedCount()).isEqualTo(2);
        assertThat(w.getIncludedAmount()).isEqualByComparingTo("200000");
        assertThat(w.getExcludedCount()).isEqualTo(1);
        assertThat(w.getExcludedAmount()).isEqualByComparingTo("282920");
        assertThat(w.getRows()).hasSize(3);
    }

    @Test
    @DisplayName("二重計上: 判定はCashManagementServiceへ委譲する(この画面に写経しない)")
    void testMisfiledWarningDelegatesJudgement() {
        when(cashManagementService.getLedgerMisfiled(any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        serviceWithMapper.misfiledWarning(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2));

        verify(cashManagementService).getLedgerMisfiled(LocalDate.of(2026, 9, 1), LocalDate.of(2026, 9, 2));
    }

    private Map<String, Object> pendingRow(long id, int slipNo, String customerName, String amount,
                                            java.sql.Timestamp printedAt) {
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("id", id);
        row.put("slip_no", slipNo);
        row.put("customer_name", customerName);
        row.put("plate_no", "1234");
        row.put("total_amount", new BigDecimal(amount));
        row.put("payment_method", "CASH");
        row.put("printed_at", printedAt);
        row.put("version", 1);
        return row;
    }
}
