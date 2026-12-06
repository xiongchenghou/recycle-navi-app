package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.DashboardDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.*;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/**
 * StatisticsService テスト
 *
 * 対象:
 *   Fix7 — 統計口径分離: Dashboard の仕入合計は PURCHASE のみ、SALE(売鉄)は saleAmount に別掲
 *   報表増強 — 顧客貢献度 / 品目マージン / 銅価連動
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("StatisticsService 統計口径分離テスト")
class StatisticsServiceTest {

    @Mock
    private SlipMapper slipMapper;

    @Mock
    private SlipItemMapper slipItemMapper;

    @Mock
    private CashDepositMapper cashDepositMapper;

    @Mock
    private CashLedgerEntryMapper cashLedgerEntryMapper;

    @Mock
    private CashExpenseMapper cashExpenseMapper;

    @Mock
    private ProductCategoryMapper productCategoryMapper;

    @Mock
    private ProductMapper productMapper;

    @Mock
    private CopperPriceMapper copperPriceMapper;

    @Mock
    private PurchasePaymentMapper purchasePaymentMapper;

    @Mock
    private CashSpentService cashSpentService;

    @InjectMocks
    private StatisticsService statisticsService;

    private Slip slip(Long id, String slipType, String amount) {
        return Slip.builder()
                .id(id)
                .slipNo(40000 + id.intValue())
                .transactionDate(LocalDateTime.now())
                .customerName(slipType.equals("SALE") ? "富山繫" : "テスト顧客")
                .totalAmount(new BigDecimal(amount))
                .totalNetWeight(new BigDecimal("100"))
                .slipType(slipType)
                .status("SAVED")
                .build();
    }

    private SlipItem item(Long slipId, String productName, String amount) {
        return SlipItem.builder()
                .slipId(slipId)
                .lineNo(1)
                .productName(productName)
                .netWeight(new BigDecimal("100"))
                .amount(new BigDecimal(amount))
                .build();
    }

    @Nested
    @DisplayName("Fix7: getTodayDashboard — 仕入(PURCHASE)と売上(SALE)の分離")
    class DashboardSeparationTests {

        @Test
        @DisplayName("仕入合計は PURCHASE のみ、SALE は saleAmount に別掲される")
        void testPurchaseAndSaleSeparated() {
            Slip purchase = slip(1L, "PURCHASE", "2500");
            Slip sale = slip(2L, "SALE", "9999");
            when(slipMapper.findByDateRange(any(), any())).thenReturn(List.of(purchase, sale));
            when(slipItemMapper.selectList(any())).thenReturn(List.of(
                    item(1L, "鉄スクラップ", "2500"),
                    item(2L, "売鉄", "9999")));
            when(slipMapper.aggregateSaleAmount(any(), any())).thenReturn(new BigDecimal("9999"));

            DashboardDTO dto = statisticsService.getTodayDashboard();

            // 仕入合計に SALE 金額が混入しない
            assertThat(dto.getTotalAmountToday()).isEqualByComparingTo("2500");
            // 売上は別掲
            assertThat(dto.getSaleAmount()).isEqualByComparingTo("9999");
            // 品目Top10にも SALE 品目が混入しない
            assertThat(dto.getTopProducts())
                    .extracting(DashboardDTO.TopProductDTO::getProductName)
                    .containsExactly("鉄スクラップ");
        }

        @Test
        @DisplayName("SALE伝票がない日: saleAmount=0、仕入合計は従来通り")
        void testNoSaleSlips() {
            Slip purchase = slip(1L, "PURCHASE", "2500");
            when(slipMapper.findByDateRange(any(), any())).thenReturn(List.of(purchase));
            when(slipItemMapper.selectList(any())).thenReturn(List.of(item(1L, "鉄スクラップ", "2500")));
            when(slipMapper.aggregateSaleAmount(any(), any())).thenReturn(BigDecimal.ZERO);

            DashboardDTO dto = statisticsService.getTodayDashboard();

            assertThat(dto.getTotalAmountToday()).isEqualByComparingTo("2500");
            assertThat(dto.getSaleAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("slipType=null の旧データは PURCHASE として扱う")
        void testNullSlipTypeTreatedAsPurchase() {
            Slip legacy = slip(1L, "PURCHASE", "3000");
            legacy.setSlipType(null);
            when(slipMapper.findByDateRange(any(), any())).thenReturn(List.of(legacy));
            when(slipItemMapper.selectList(any())).thenReturn(List.of(item(1L, "鉄スクラップ", "3000")));
            when(slipMapper.aggregateSaleAmount(any(), any())).thenReturn(BigDecimal.ZERO);

            DashboardDTO dto = statisticsService.getTodayDashboard();

            assertThat(dto.getTotalAmountToday()).isEqualByComparingTo("3000");
        }
    }

    // ====================== 報表増強 ======================

    private static Map<String, Object> row(Object... kv) {
        Map<String, Object> m = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) m.put((String) kv[i], kv[i + 1]);
        return m;
    }

    @Nested
    @DisplayName("顧客貢献度ランキング getCustomerContribution")
    class CustomerContributionTests {

        private final LocalDate from = LocalDate.of(2026, 7, 1);
        private final LocalDate to = LocalDate.of(2026, 7, 31);

        @Test
        @DisplayName("構成比・平均単価が期間仕入総額から計算される")
        void testShareAndAvgUnitPrice() {
            when(slipMapper.aggregateCustomerContribution(any(), any(), anyInt())).thenReturn(List.of(
                    row("customer_name", "顧客A", "plate_no", "1234", "slip_count", 4L,
                        "total_amount", new BigDecimal("60000"), "total_weight", new BigDecimal("500")),
                    row("customer_name", "顧客B", "plate_no", "88", "slip_count", 1L,
                        "total_amount", new BigDecimal("40000"), "total_weight", new BigDecimal("100"))));
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(
                    row("slip_count", 5L, "total_amount", new BigDecimal("100000"), "total_weight", new BigDecimal("600")));

            List<ReportStatsDTO.CustomerContribution> list =
                    statisticsService.getCustomerContribution(from, to, 20);

            assertThat(list).hasSize(2);
            ReportStatsDTO.CustomerContribution a = list.get(0);
            assertThat(a.getCustomerName()).isEqualTo("顧客A");
            assertThat(a.getSlipCount()).isEqualTo(4);
            assertThat(a.getSharePercent()).isEqualByComparingTo("60.00");
            assertThat(a.getAvgUnitPrice()).isEqualByComparingTo("120.00"); // 60000 / 500
            assertThat(list.get(1).getSharePercent()).isEqualByComparingTo("40.00");
            assertThat(list.get(1).getAvgUnitPrice()).isEqualByComparingTo("400.00");
        }

        @Test
        @DisplayName("重量0の顧客は平均単価 null（ゼロ除算防止）")
        void testZeroWeightAvgNull() {
            when(slipMapper.aggregateCustomerContribution(any(), any(), anyInt())).thenReturn(List.of(
                    row("customer_name", "顧客C", "plate_no", "7", "slip_count", 1L,
                        "total_amount", new BigDecimal("5000"), "total_weight", BigDecimal.ZERO)));
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(
                    row("slip_count", 1L, "total_amount", new BigDecimal("5000"), "total_weight", BigDecimal.ZERO));

            List<ReportStatsDTO.CustomerContribution> list =
                    statisticsService.getCustomerContribution(from, to, 20);

            assertThat(list.get(0).getAvgUnitPrice()).isNull();
            assertThat(list.get(0).getSharePercent()).isEqualByComparingTo("100.00");
        }

        @Test
        @DisplayName("期間総額0のとき構成比は0（ゼロ除算防止）")
        void testZeroPeriodTotal() {
            when(slipMapper.aggregateCustomerContribution(any(), any(), anyInt())).thenReturn(List.of(
                    row("customer_name", "顧客D", "plate_no", "9", "slip_count", 1L,
                        "total_amount", BigDecimal.ZERO, "total_weight", BigDecimal.ZERO)));
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(
                    row("slip_count", 1L, "total_amount", BigDecimal.ZERO, "total_weight", BigDecimal.ZERO));

            List<ReportStatsDTO.CustomerContribution> list =
                    statisticsService.getCustomerContribution(from, to, 20);

            assertThat(list.get(0).getSharePercent()).isEqualByComparingTo("0");
        }
    }

    @Nested
    @DisplayName("品目マージン分析 getProductMargin")
    class ProductMarginTests {

        private final LocalDate from = LocalDate.of(2026, 7, 1);
        private final LocalDate to = LocalDate.of(2026, 7, 31);

        @Test
        @DisplayName("仕入側と売鉄側が product_name で結合されマージンが計算される")
        void testMarginBothSides() {
            when(slipItemMapper.aggregateByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "ピカ銅", "total_weight", new BigDecimal("200"),
                        "total_amount", new BigDecimal("240000"), "count", 3L)));
            when(slipItemMapper.aggregateSaleByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "ピカ銅", "total_weight", new BigDecimal("100"),
                        "total_amount", new BigDecimal("130000"), "count", 1L)));

            List<ReportStatsDTO.ProductMargin> list = statisticsService.getProductMargin(from, to);

            assertThat(list).hasSize(1);
            ReportStatsDTO.ProductMargin m = list.get(0);
            assertThat(m.getPurchaseAvgPrice()).isEqualByComparingTo("1200.00"); // 240000/200
            assertThat(m.getSaleAvgPrice()).isEqualByComparingTo("1300.00");     // 130000/100
            assertThat(m.getMargin()).isEqualByComparingTo("100.00");            // 1300-1200
        }

        @Test
        @DisplayName("仕入のみの品目: 売却側 null・マージン null（null-safe）")
        void testPurchaseOnly() {
            when(slipItemMapper.aggregateByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "鉄スクラップ", "total_weight", new BigDecimal("1000"),
                        "total_amount", new BigDecimal("50000"), "count", 5L)));
            when(slipItemMapper.aggregateSaleByProduct(any(), any())).thenReturn(List.of());

            List<ReportStatsDTO.ProductMargin> list = statisticsService.getProductMargin(from, to);

            assertThat(list).hasSize(1);
            ReportStatsDTO.ProductMargin m = list.get(0);
            assertThat(m.getPurchaseAvgPrice()).isEqualByComparingTo("50.00");
            assertThat(m.getSaleAvgPrice()).isNull();
            assertThat(m.getSaleWeight()).isNull();
            assertThat(m.getMargin()).isNull();
        }

        @Test
        @DisplayName("売鉄のみの品目も結果に含まれる（仕入側 null）")
        void testSaleOnly() {
            when(slipItemMapper.aggregateByProduct(any(), any())).thenReturn(List.of());
            when(slipItemMapper.aggregateSaleByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "売鉄", "total_weight", new BigDecimal("3000"),
                        "total_amount", new BigDecimal("90000"), "count", 2L)));

            List<ReportStatsDTO.ProductMargin> list = statisticsService.getProductMargin(from, to);

            assertThat(list).hasSize(1);
            ReportStatsDTO.ProductMargin m = list.get(0);
            assertThat(m.getProductName()).isEqualTo("売鉄");
            assertThat(m.getPurchaseAvgPrice()).isNull();
            assertThat(m.getSaleAvgPrice()).isEqualByComparingTo("30.00");
            assertThat(m.getMargin()).isNull();
        }

        @Test
        @DisplayName("売却重量0なら売却平均 null（ゼロ除算防止）")
        void testZeroSaleWeight() {
            when(slipItemMapper.aggregateByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "アルミ", "total_weight", new BigDecimal("10"),
                        "total_amount", new BigDecimal("2000"), "count", 1L)));
            when(slipItemMapper.aggregateSaleByProduct(any(), any())).thenReturn(List.of(
                    row("product_name", "アルミ", "total_weight", BigDecimal.ZERO,
                        "total_amount", BigDecimal.ZERO, "count", 1L)));

            List<ReportStatsDTO.ProductMargin> list = statisticsService.getProductMargin(from, to);

            assertThat(list.get(0).getSaleAvgPrice()).isNull();
            assertThat(list.get(0).getMargin()).isNull();
        }
    }

    @Nested
    @DisplayName("銅価連動 getCopperCorrelation")
    class CopperCorrelationTests {

        @Test
        @DisplayName("建値と銅類仕入が日付でマージされ、欠損日は price=null / weight=0")
        void testDailyMerge() {
            LocalDate from = LocalDate.of(2026, 7, 1);
            LocalDate to = LocalDate.of(2026, 7, 3);

            when(copperPriceMapper.findDailyLatestInRange(from, to)).thenReturn(List.of(
                    row("price_date", java.sql.Date.valueOf("2026-07-01"), "price", new BigDecimal("1520")),
                    row("price_date", java.sql.Date.valueOf("2026-07-03"), "price", new BigDecimal("1560"))));
            when(slipItemMapper.aggregateCategoryDaily(any(), any(), eq("銅類"))).thenReturn(List.of(
                    row("tx_date", java.sql.Date.valueOf("2026-07-01"),
                        "total_weight", new BigDecimal("120.5"), "total_amount", new BigDecimal("180000")),
                    row("tx_date", java.sql.Date.valueOf("2026-07-02"),
                        "total_weight", new BigDecimal("80"), "total_amount", new BigDecimal("96000"))));

            List<ReportStatsDTO.CopperCorrelationPoint> points =
                    statisticsService.getCopperCorrelation(from, to);

            assertThat(points).hasSize(3);
            assertThat(points.get(0).getDate()).isEqualTo("2026-07-01");
            assertThat(points.get(0).getCopperPrice()).isEqualByComparingTo("1520");
            assertThat(points.get(0).getPurchaseWeight()).isEqualByComparingTo("120.5");
            // 7/2: 建値なし → null、仕入あり
            assertThat(points.get(1).getCopperPrice()).isNull();
            assertThat(points.get(1).getPurchaseWeight()).isEqualByComparingTo("80");
            // 7/3: 建値あり、仕入なし → 0
            assertThat(points.get(2).getCopperPrice()).isEqualByComparingTo("1560");
            assertThat(points.get(2).getPurchaseWeight()).isEqualByComparingTo("0");
            assertThat(points.get(2).getPurchaseAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("from > to のとき空リスト（無限ループ防止）")
        void testInvertedRange() {
            List<ReportStatsDTO.CopperCorrelationPoint> points = statisticsService.getCopperCorrelation(
                    LocalDate.of(2026, 7, 10), LocalDate.of(2026, 7, 1));
            assertThat(points).isEmpty();
        }
    }

    // ====================================================================
    //  P2-17: ダッシュボード現金フローは現金管理ページと同一口径
    // ====================================================================

    @Nested
    @DisplayName("P2-17: 現金フロー — 現金口径（現金記帳のみ・印紙控除後の実付額・買掛金現金支払は式に入れない）")
    class CashFlowScopeTests {

        @Test
        @DisplayName("支払は sumCashByDateRange（月結/振込を含まない）−印紙控除。買掛金現金支払は式に入れず、参考として露出する")
        void cashFlowUsesCashScopeAndSubtractsPayablePayments() {
            LocalDate from = LocalDate.of(2026, 8, 1);
            LocalDate to = LocalDate.of(2026, 8, 31);
            when(cashDepositMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("10000000"));
            when(cashLedgerEntryMapper.sumCashByDateRange(from, to)).thenReturn(new BigDecimal("6000000"));
            when(cashExpenseMapper.sumByDateRange(from, to)).thenReturn(new BigDecimal("500000"));
            when(purchasePaymentMapper.sumCashByDateRange(from, to)).thenReturn(new BigDecimal("2000000"));
            when(cashSpentService.stampDeduction(from, to)).thenReturn(new BigDecimal("2000"));

            var cashFlow = statisticsService.getDashboardV2(from, to).getCashFlow();

            assertThat(cashFlow.getTotalPayments())
                    .as("支払は現金(CASH)記帳のみ — 全支払方法合計だと非現金19%が混ざり現金管理ページと毎月2千万級で食い違う")
                    .isEqualByComparingTo("5998000"); // 6,000,000 − 印紙 2,000（実付額）
            assertThat(cashFlow.getTotalPayablePayments())
                    .as("買掛金現金支払は参考として返すが、式には入れない")
                    .isEqualByComparingTo("2000000");
            assertThat(cashFlow.getBalance())
                    .as("純増減 = 入金 − 実付額 − 費用（買掛金現金支払は引かない）")
                    .isEqualByComparingTo("3502000");
            // 全支払方法の合計（旧口径）が使われていないこと
            verify(cashLedgerEntryMapper, never()).sumByDateRange(from, to);
        }
    }

    @Nested
    @DisplayName("Dashboard V2: 売上の別掲（F8-E）")
    class DashboardV2SaleTests {

        private final LocalDate from = LocalDate.of(2026, 9, 1);
        private final LocalDate to = LocalDate.of(2026, 9, 30);

        private Map<String, Object> agg(String count, String amount, String weight) {
            Map<String, Object> m = new HashMap<>();
            m.put("slip_count", Long.valueOf(count));
            m.put("total_amount", new BigDecimal(amount));
            m.put("total_weight", new BigDecimal(weight));
            return m;
        }

        @Test
        @DisplayName("売上は仕入合計に足さず saleAmount へ別掲する")
        void saleIsReportedSeparately() {
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(agg("12", "3000000", "50000"));
            when(slipMapper.aggregateSaleAmount(any(), any()))
                    .thenReturn(new BigDecimal("8000000"))   // 当期
                    .thenReturn(new BigDecimal("6000000"));  // 比較期間

            var summary = statisticsService.getDashboardV2(from, to).getTodaySummary();

            assertThat(summary.getTotalAmount())
                    .as("仕入合計に売上が混ざったら口径分離(Fix7)が壊れている")
                    .isEqualByComparingTo("3000000");
            assertThat(summary.getSaleAmount()).isEqualByComparingTo("8000000");
            assertThat(summary.getYesterdaySaleAmount()).isEqualByComparingTo("6000000");
        }

        @Test
        @DisplayName("売鉄が 1 枚も無ければ 0 を返す（null を画面に流さない）")
        void nullSaleAmountBecomesZero() {
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(agg("12", "3000000", "50000"));
            when(slipMapper.aggregateSaleAmount(any(), any())).thenReturn(null);

            var summary = statisticsService.getDashboardV2(from, to).getTodaySummary();

            assertThat(summary.getSaleAmount()).isEqualByComparingTo("0");
            assertThat(summary.getYesterdaySaleAmount()).isEqualByComparingTo("0");
        }

        @Test
        @DisplayName("全期間表示では比較期間の売上を引きに行かない（比較する相手が無い）")
        void allTimeSkipsComparisonQuery() {
            when(slipMapper.aggregateSummary(any(), any())).thenReturn(agg("12", "3000000", "50000"));
            when(slipMapper.aggregateSaleAmount(any(), any())).thenReturn(new BigDecimal("8000000"));

            var summary = statisticsService.getDashboardV2(null, null).getTodaySummary();

            assertThat(summary.getSaleAmount()).isEqualByComparingTo("8000000");
            assertThat(summary.getYesterdaySaleAmount()).isEqualByComparingTo("0");
            verify(slipMapper, times(1)).aggregateSaleAmount(any(), any());
        }
    }

    // ====================================================================
    //  2026-08-14: OPERATOR が dashboard-v2 の週次トレンドで全社7日分を取れた穴
    // ====================================================================

    @Nested
    @DisplayName("Dashboard V2: 非ADMINはトレンドも要求範囲に閉じ込める（当日クランプの迂回防止）")
    class DashboardV2TrendScopeTests {

        private final LocalDate today = LocalDate.of(2026, 8, 11);

        @Test
        @DisplayName("restrictTrendToRange=true: 単日クエリでもトレンドは1日分だけ取得する（7日分を問い合わせない）")
        void restrictedCallNarrowsTrendQueryToRequestedRange() {
            var dashboard = statisticsService.getDashboardV2(today, today, true);

            // dtTo は rangeTo.plusDays(1) で共通。dateFrom だけが「7日前」ではなく「当日」になっていること
            verify(slipMapper).aggregateDailyTrend(
                    eq(today.atStartOfDay()), eq(today.plusDays(1).atStartOfDay()));
            verify(slipItemMapper).aggregateDailyQuantities(
                    eq(today.atStartOfDay()), eq(today.plusDays(1).atStartOfDay()));
            verify(slipItemMapper).aggregateQuantitySummary(
                    eq(today.atStartOfDay()), eq(today.plusDays(1).atStartOfDay()));
            verify(slipItemMapper, times(1)).aggregateQuantitySummary(any(), any());
            assertThat(dashboard.getTodaySummary().getYesterdayQuantityBreakdown()).isNull();
        }

        @Test
        @DisplayName("restrictTrendToRange=true: 返る weeklyTrend も要求範囲と同じ1件だけ")
        void restrictedCallReturnsTrendSizedToRequestedRange() {
            var result = statisticsService.getDashboardV2(today, today, true);

            assertThat(result.getWeeklyTrend())
                    .as("非ADMINは todaySummary(当日のみ) と weeklyTrend が矛盾してはいけない — "
                            + "trendDays=7 のままだと当日クランプの意味が無い")
                    .hasSize(1);
        }

        @Test
        @DisplayName("restrictTrendToRange=false(2引数版): ADMIN が単日を選んだときは従来どおり7日分の文脈を見せる（回帰防止）")
        void unrestrictedSingleDayStillGetsSevenDayTrend() {
            statisticsService.getDashboardV2(today, today);

            verify(slipMapper).aggregateDailyTrend(
                    eq(today.minusDays(6).atStartOfDay()), eq(today.plusDays(1).atStartOfDay()));
        }

        @Test
        @DisplayName("restrictTrendToRange=false: weeklyTrend は従来どおり7件")
        void unrestrictedSingleDayTrendHasSevenEntries() {
            var result = statisticsService.getDashboardV2(today, today);

            assertThat(result.getWeeklyTrend()).hasSize(7);
        }
    }

}
