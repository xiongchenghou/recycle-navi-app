package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.scrapmetalrecycling.dto.DashboardDTO;
import com.scrapmetalrecycling.dto.DashboardV2DTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.entity.Product;
import com.scrapmetalrecycling.entity.ProductCategory;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Service
@Transactional(readOnly = true)
@RequiredArgsConstructor
public class StatisticsService {

    private static final Logger log = LoggerFactory.getLogger(StatisticsService.class);

    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final CashDepositMapper cashDepositMapper;
    private final CashLedgerEntryMapper cashLedgerEntryMapper;
    private final CashExpenseMapper cashExpenseMapper;
    private final PurchasePaymentMapper purchasePaymentMapper;
    private final ProductCategoryMapper productCategoryMapper;
    private final ProductMapper productMapper;
    private final CopperPriceMapper copperPriceMapper;
    private final CashSpentService cashSpentService;

    // ====================== V1 (既存) ======================

    public DashboardDTO getTodayDashboard() {
        LocalDate today = JstBusinessDate.today();
        LocalDateTime start = today.atStartOfDay();
        LocalDateTime end = today.plusDays(1).atStartOfDay();

        // 一覧用の SQL を借りているので、テストの伝票（V123・BOARD #66）はここで外す（一覧からは外さない）
        List<Slip> todaySlips = slipMapper.findByDateRange(start, end).stream()
                .filter(s -> !Boolean.TRUE.equals(s.getIsTest()))
                .collect(Collectors.toList());
        loadItemsBatch(todaySlips);

        // 統計口径分離: 金額・品目Top10は仕入(PURCHASE)のみ。SALE(売鉄)は saleAmount に別掲。
        List<Slip> purchaseSlips = todaySlips.stream()
                .filter(s -> !"SALE".equals(s.getSlipType()))
                .collect(Collectors.toList());

        int totalSlips = todaySlips.size();
        BigDecimal totalAmount = purchaseSlips.stream()
                .map(Slip::getTotalAmount)
                .filter(a -> a != null)
                .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal saleAmount = slipMapper.aggregateSaleAmount(start, end);
        if (saleAmount == null) saleAmount = BigDecimal.ZERO;

        List<DashboardDTO.TopProductDTO> topProducts = purchaseSlips.stream()
                .flatMap(slip -> slip.getItems().stream())
                .filter(item -> item.getProductName() != null)
                .collect(Collectors.groupingBy(SlipItem::getProductName))
                .entrySet().stream()
                .map(entry -> {
                    BigDecimal weight = entry.getValue().stream()
                            .map(SlipItem::getNetWeight)
                            .filter(w -> w != null)
                            .reduce(BigDecimal.ZERO, BigDecimal::add);
                    BigDecimal amount = entry.getValue().stream()
                            .map(SlipItem::getAmount)
                            .filter(a -> a != null)
                            .reduce(BigDecimal.ZERO, BigDecimal::add);
                    return DashboardDTO.TopProductDTO.builder()
                            .productName(entry.getKey())
                            .totalWeight(weight)
                            .totalAmount(amount)
                            .build();
                })
                .sorted(Comparator.comparing(DashboardDTO.TopProductDTO::getTotalAmount).reversed())
                .limit(10)
                .collect(Collectors.toList());

        return DashboardDTO.builder()
                .totalSlipsToday(totalSlips)
                .totalAmountToday(totalAmount)
                .saleAmount(saleAmount)
                .topProducts(topProducts)
                .build();
    }

    public List<Map<String, Object>> getDailyStatistics(LocalDate date) {
        LocalDateTime start = date.atStartOfDay();
        LocalDateTime end = date.plusDays(1).atStartOfDay();
        // SQL集計版（N+1回避）
        return convertProductStats(slipItemMapper.aggregateByProduct(start, end),
                groupQuantities(slipItemMapper.aggregateProductQuantities(start, end),
                        row -> (String) row.get("product_name")));
    }

    public List<Map<String, Object>> getMonthlyStatistics(int year, int month) {
        LocalDate startDate = LocalDate.of(year, month, 1);
        LocalDate endDate = startDate.plusMonths(1);
        // SQL集計版（N+1回避）
        return convertProductStats(slipItemMapper.aggregateByProduct(startDate.atStartOfDay(), endDate.atStartOfDay()),
                groupQuantities(slipItemMapper.aggregateProductQuantities(startDate.atStartOfDay(), endDate.atStartOfDay()),
                        row -> (String) row.get("product_name")));
    }

    private List<Map<String, Object>> convertProductStats(List<Map<String, Object>> rows,
                                                         Map<String, QuantityBreakdownDTO> quantities) {
        return rows.stream().map(row -> Map.<String, Object>of(
                "productName", row.get("product_name"),
                "totalWeight", toBd(row.get("total_weight")),
                "totalAmount", toBd(row.get("total_amount")),
                "count", toInt(row.get("count")),
                "transactionCount", toInt(row.get("count")),
                "quantityBreakdown", quantities.getOrDefault(row.get("product_name"), QuantityBreakdownDTO.builder().build())
        )).collect(Collectors.toList());
    }

    // ====================== V2 (期間対応 — SQL集計版) ======================

    /** ADMIN・内部呼び出し用 — トレンドは常に isSingleDay の形だけで決める（従来どおり）。 */
    public DashboardV2DTO getDashboardV2(LocalDate from, LocalDate to) {
        return getDashboardV2(from, to, false);
    }

    /**
     * @param restrictTrendToRange <b>非 ADMIN からの呼び出しで true にすること。</b>
     *
     * <p>コントローラは非 ADMIN のとき from=to=today にクランプするが、それだけでは
     * 下の trendDays 決定が「単日かどうか」（isSingleDay）でしか分岐しないため、
     * クランプされた単日も ADMIN が能動的に選んだ単日も同じ扱いになり、
     * <b>trendDays=7 が選ばれて当日クランプを迂回した週次トレンドが返ってしまう</b>。
     * 2026-08-11 実測: OPERATOR が dashboard-v2 に任意の from/to を投げても
     * todaySummary は当日だけに収まっていたが、weeklyTrend だけ ADMIN と
     * バイト単位で同一の直近7日分（例: 08/07 48件 ¥5,866,379）を取得できた。
     * このコメント自身が「トレンドまで取れてしまう」と名指ししていた穴。</p>
     *
     * <p>「単日かどうか」ではなく「呼び出し元が制限対象かどうか」で分けることで、
     * ADMIN が単日を選んだときの本来の7日間トレンド機能は壊さずに、
     * 非 ADMIN のときだけ trendDays を実際の要求範囲（= periodDays）に閉じ込める。</p>
     */
    public DashboardV2DTO getDashboardV2(LocalDate from, LocalDate to, boolean restrictTrendToRange) {
        long t0 = System.currentTimeMillis();
        LocalDate today = JstBusinessDate.today();

        // 期間の決定
        boolean isAllTime = (from == null && to == null);
        LocalDate rangeFrom = isAllTime ? LocalDate.of(2020, 1, 1) : (from != null ? from : LocalDate.of(2020, 1, 1));
        LocalDate rangeTo = isAllTime ? today : (to != null ? to : today);
        boolean isSingleDay = rangeFrom.equals(rangeTo);

        LocalDateTime dtFrom = rangeFrom.atStartOfDay();
        LocalDateTime dtTo = rangeTo.plusDays(1).atStartOfDay();

        // 比較期間
        long periodDays = java.time.temporal.ChronoUnit.DAYS.between(rangeFrom, rangeTo) + 1;
        LocalDateTime compDtFrom = rangeFrom.minusDays(periodDays).atStartOfDay();
        LocalDateTime compDtTo = rangeFrom.atStartOfDay();

        // SQL集計（全レコードロード不要）
        Map<String, Object> summary = slipMapper.aggregateSummary(dtFrom, dtTo);
        Map<String, Object> compSummary = isAllTime
                ? Map.of("slip_count", 0L, "total_amount", BigDecimal.ZERO, "total_weight", BigDecimal.ZERO)
                : slipMapper.aggregateSummary(compDtFrom, compDtTo);

        // トレンド
        // 非 ADMIN(restrictTrendToRange) はクランプされた要求範囲(periodDays)そのものに閉じ込める。
        // ADMIN の単日選択は従来どおり7日間の文脈を見せる — 「単日かどうか」で分けると両者を混同する。
        int trendDays = restrictTrendToRange ? (int) periodDays : (isSingleDay ? 7 : 30);
        LocalDate trendStart = rangeTo.minusDays(trendDays - 1);
        List<Map<String, Object>> trendRows = slipMapper.aggregateDailyTrend(
                trendStart.atStartOfDay(), dtTo);

        // 売上は別掲（仕入の集計 SQL は slip_type='PURCHASE' で絞っているので混ざらない）
        BigDecimal saleAmount = slipMapper.aggregateSaleAmount(dtFrom, dtTo);
        BigDecimal compSaleAmount = isAllTime
                ? BigDecimal.ZERO
                : slipMapper.aggregateSaleAmount(compDtFrom, compDtTo);
        // 件数も別掲する。金額だけ出しても「何枚の売上なのか」が読めず、
        // 隣の「仕入 N件」と並んだときに片方だけ件数が無い状態になっていた
        Long saleCount = slipMapper.aggregateSaleCount(dtFrom, dtTo);

        // 数量は明細の単位スナップショットを別集計する。伝票金額/件数と商品順位の母数は変えない。
        QuantityBreakdownDTO quantities = buildQuantityBreakdown(slipItemMapper.aggregateQuantitySummary(dtFrom, dtTo));
        // 非 ADMIN に比較期の新しい明細情報を追加公開しない（既存の比較金額/重量は互換維持）。
        QuantityBreakdownDTO comparisonQuantities = restrictTrendToRange ? null
                : isAllTime ? QuantityBreakdownDTO.builder().build()
                : buildQuantityBreakdown(slipItemMapper.aggregateQuantitySummary(compDtFrom, compDtTo));
        Map<LocalDate, QuantityBreakdownDTO> trendQuantities = groupQuantities(
                slipItemMapper.aggregateDailyQuantities(trendStart.atStartOfDay(), dtTo),
                row -> toLocalDate(row.get("tx_date")));
        Map<String, QuantityBreakdownDTO> categoryQuantities = groupQuantities(
                slipItemMapper.aggregateCategoryQuantities(dtFrom, dtTo), row -> (String) row.get("category_name"));
        Map<String, QuantityBreakdownDTO> productQuantities = groupQuantities(
                slipItemMapper.aggregateProductQuantities(dtFrom, dtTo), row -> (String) row.get("product_name"));

        DashboardV2DTO result = DashboardV2DTO.builder()
                .todaySummary(buildSummaryFromMap(summary, compSummary, saleAmount, compSaleAmount, saleCount,
                        quantities, comparisonQuantities))
                .weeklyTrend(buildTrendFromMaps(trendRows, trendStart, rangeTo, trendQuantities))
                .categoryBreakdown(buildCategoryFromMaps(slipItemMapper.aggregateCategoryBreakdown(dtFrom, dtTo), categoryQuantities))
                .topCustomers(buildTopCustomersFromMaps(slipMapper.aggregateTopCustomers(dtFrom, dtTo, 5)))
                .hourlyActivity(buildHourlyFromMaps(slipMapper.aggregateHourlyActivity(dtFrom, dtTo)))
                .statusSummary(withUnrecorded(buildStatusFromMaps(slipMapper.aggregateStatusSummary(dtFrom, dtTo)), dtFrom, dtTo))
                .cashFlow(buildCashFlowRange(rangeFrom, rangeTo))
                .topProducts(buildTopProductsFromMaps(slipItemMapper.aggregateTopProducts(dtFrom, dtTo, 10), productQuantities))
                .build();

        log.info("getDashboardV2 completed in {}ms (range: {} ~ {})", System.currentTimeMillis() - t0, rangeFrom, rangeTo);
        return result;
    }

    private DashboardV2DTO.TodaySummary buildSummaryFromMap(Map<String, Object> curr, Map<String, Object> comp,
                                                            BigDecimal saleAmount, BigDecimal compSaleAmount,
                                                            Long saleCount, QuantityBreakdownDTO quantities,
                                                            QuantityBreakdownDTO comparisonQuantities) {
        int count = toInt(curr.get("slip_count"));
        BigDecimal amount = toBd(curr.get("total_amount"));
        BigDecimal weight = toBd(curr.get("total_weight"));
        BigDecimal avg = count > 0
                ? amount.divide(BigDecimal.valueOf(count), 0, RoundingMode.HALF_UP)
                : BigDecimal.ZERO;

        return DashboardV2DTO.TodaySummary.builder()
                .slipCount(count)
                .totalAmount(amount)
                .totalWeight(weight)
                .avgAmountPerSlip(avg)
                .yesterdaySlipCount(toInt(comp.get("slip_count")))
                .yesterdayTotalAmount(toBd(comp.get("total_amount")))
                .yesterdayTotalWeight(toBd(comp.get("total_weight")))
                .quantityBreakdown(quantities)
                .yesterdayQuantityBreakdown(comparisonQuantities)
                .saleAmount(saleAmount != null ? saleAmount : BigDecimal.ZERO)
                .yesterdaySaleAmount(compSaleAmount != null ? compSaleAmount : BigDecimal.ZERO)
                .saleCount(saleCount != null ? saleCount.intValue() : 0)
                .build();
    }

    private List<DashboardV2DTO.DailyTrend> buildTrendFromMaps(List<Map<String, Object>> rows,
                                                                 LocalDate start, LocalDate end,
                                                                 Map<LocalDate, QuantityBreakdownDTO> quantities) {
        Map<LocalDate, Map<String, Object>> byDate = new HashMap<>();
        for (Map<String, Object> row : rows) {
            LocalDate d = toLocalDate(row.get("tx_date"));
            if (d != null) byDate.put(d, row);
        }

        DateTimeFormatter fmt = DateTimeFormatter.ofPattern("MM/dd");
        List<DashboardV2DTO.DailyTrend> result = new ArrayList<>();
        for (LocalDate d = start; !d.isAfter(end); d = d.plusDays(1)) {
            Map<String, Object> row = byDate.get(d);
            result.add(DashboardV2DTO.DailyTrend.builder()
                    .date(d.format(fmt))
                    .slipCount(row != null ? toInt(row.get("slip_count")) : 0)
                    .totalAmount(row != null ? toBd(row.get("total_amount")) : BigDecimal.ZERO)
                    .totalWeight(row != null ? toBd(row.get("total_weight")) : BigDecimal.ZERO)
                    .quantityBreakdown(quantities.getOrDefault(d, QuantityBreakdownDTO.builder().build()))
                    .build());
        }
        return result;
    }

    private List<DashboardV2DTO.CategoryBreakdown> buildCategoryFromMaps(List<Map<String, Object>> rows,
                                                                       Map<String, QuantityBreakdownDTO> quantities) {
        String[] fallbackColors = {"#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#06b6d4", "#84cc16"};
        int colorIdx = 0;
        List<DashboardV2DTO.CategoryBreakdown> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            String color = row.get("color") != null ? (String) row.get("color")
                    : fallbackColors[colorIdx % fallbackColors.length];
            colorIdx++;
            result.add(DashboardV2DTO.CategoryBreakdown.builder()
                    .categoryName((String) row.get("category_name"))
                    .color(color)
                    .totalAmount(toBd(row.get("total_amount")))
                    .totalWeight(toBd(row.get("total_weight")))
                    .itemCount(toInt(row.get("item_count")))
                    .quantityBreakdown(quantities.getOrDefault(row.get("category_name"), QuantityBreakdownDTO.builder().build()))
                    .build());
        }
        return result;
    }

    private List<DashboardV2DTO.TopCustomer> buildTopCustomersFromMaps(List<Map<String, Object>> rows) {
        return rows.stream().map(row -> DashboardV2DTO.TopCustomer.builder()
                .customerName((String) row.get("customer_name"))
                .plateNo(row.get("plate_no") != null ? (String) row.get("plate_no") : "")
                .totalAmount(toBd(row.get("total_amount")))
                .slipCount(toInt(row.get("slip_count")))
                .build()).collect(Collectors.toList());
    }

    private List<DashboardV2DTO.HourlyActivity> buildHourlyFromMaps(List<Map<String, Object>> rows) {
        Map<Integer, Map<String, Object>> byHour = new HashMap<>();
        for (Map<String, Object> row : rows) {
            byHour.put(toInt(row.get("hour")), row);
        }
        List<DashboardV2DTO.HourlyActivity> result = new ArrayList<>();
        for (int h = 0; h < 24; h++) {
            Map<String, Object> row = byHour.get(h);
            result.add(DashboardV2DTO.HourlyActivity.builder()
                    .hour(h)
                    .slipCount(row != null ? toInt(row.get("slip_count")) : 0)
                    .totalAmount(row != null ? toBd(row.get("total_amount")) : BigDecimal.ZERO)
                    .build());
        }
        return result;
    }

    /** 取れなければ null のまま（画面は旧口径に戻らず「—」を出す）。 */
    private DashboardV2DTO.StatusSummary withUnrecorded(DashboardV2DTO.StatusSummary s, LocalDateTime from, LocalDateTime to) {
        try {
            s.setUnrecordedPurchaseCount(slipMapper.countPrintedUnrecordedPurchase(from, to));
        } catch (Exception e) {
            log.warn("未記入の買取が数えられません {}", e.toString());
        }
        return s;
    }

    private DashboardV2DTO.StatusSummary buildStatusFromMaps(List<Map<String, Object>> rows) {
        int saved = 0, printed = 0, confirmed = 0;
        for (Map<String, Object> row : rows) {
            String status = (String) row.get("status");
            int cnt = toInt(row.get("cnt"));
            switch (status != null ? status : "SAVED") {
                case "LEDGER_CONFIRMED": confirmed = cnt; break;
                case "PRINTED": printed = cnt; break;
                default: saved += cnt; break;
            }
        }
        return DashboardV2DTO.StatusSummary.builder()
                .savedCount(saved).printedCount(printed).ledgerConfirmedCount(confirmed)
                .build();
    }

    /**
     * ダッシュボードの現金フロー（P2-17: 現金管理ページと同一口径）。
     *
     * <p>以前は支払に全支払方法（月結・振込を含む）の記帳額を使い、買掛金の現金支払を
     * 引いていなかった。非現金が 19.1% ある実勢では現金管理ページと毎月2千万円級で
     * 食い違い、どちらが正しいのか画面から判別できなかった。現金口径
     * = 入金 − 現金伝票支払（実付額） − 費用 に統一する（買掛金の現金支払は式に入れない・2026-10-08）。
     * 繰越は含まない（期間の純増減）— 表示名も「残高」ではなく「純増減」。</p>
     */
    private DashboardV2DTO.CashFlowSummary buildCashFlowRange(LocalDate from, LocalDate to) {
        BigDecimal deposits = cashDepositMapper.sumByDateRange(from, to);
        // 払った現金＝出納帳の現金合計 − 印紙控除（実付額。日結と同じ CashSpentService・大王 2026-10-08）
        BigDecimal payments = cashLedgerEntryMapper.sumCashByDateRange(from, to);
        BigDecimal stampDeduction = cashSpentService.stampDeduction(from, to);
        BigDecimal expenses = cashExpenseMapper.sumByDateRange(from, to);
        BigDecimal payablePayments = purchasePaymentMapper.sumCashByDateRange(from, to);
        if (deposits == null) deposits = BigDecimal.ZERO;
        if (payments == null) payments = BigDecimal.ZERO;
        if (stampDeduction != null) payments = payments.subtract(stampDeduction);
        if (expenses == null) expenses = BigDecimal.ZERO;
        if (payablePayments == null) payablePayments = BigDecimal.ZERO;

        return DashboardV2DTO.CashFlowSummary.builder()
                .totalDeposits(deposits)
                .totalPayments(payments)
                .totalExpenses(expenses)
                .totalPayablePayments(payablePayments)
                .balance(deposits.subtract(payments).subtract(expenses))
                .build();
    }

    private List<DashboardV2DTO.TopProduct> buildTopProductsFromMaps(List<Map<String, Object>> rows,
                                                                  Map<String, QuantityBreakdownDTO> quantities) {
        return rows.stream().map(row -> DashboardV2DTO.TopProduct.builder()
                .productName((String) row.get("product_name"))
                .category(row.get("category") != null ? (String) row.get("category") : "")
                .totalWeight(toBd(row.get("total_weight")))
                .totalAmount(toBd(row.get("total_amount")))
                .transactionCount(toInt(row.get("tx_count")))
                .quantityBreakdown(quantities.getOrDefault(row.get("product_name"), QuantityBreakdownDTO.builder().build()))
                .build()).collect(Collectors.toList());
    }

    /** 単位が判明した数量のみを合計し、未確認明細・明細欠落は別々に数える。 */
    private QuantityBreakdownDTO buildQuantityBreakdown(List<Map<String, Object>> rows) {
        Map<String, BigDecimal> byUnit = new TreeMap<>();
        long unknownRows = 0;
        long missingSlips = 0;
        for (Map<String, Object> row : rows) {
            String unit = (String) row.get("unit");
            if (unit != null) byUnit.merge(unit, toBd(row.get("quantity")), BigDecimal::add);
            if (row.get("unknown_unit_rows") instanceof Number count) unknownRows += count.longValue();
            if (row.get("missing_detail_slips") instanceof Number count) missingSlips += count.longValue();
        }
        return QuantityBreakdownDTO.builder()
                .quantities(byUnit.entrySet().stream()
                        .map(entry -> new QuantityBreakdownDTO.Quantity(entry.getKey(), entry.getValue()))
                        .toList())
                .unknownUnitRows(unknownRows)
                .missingDetailSlips(missingSlips)
                .build();
    }

    private <K> Map<K, QuantityBreakdownDTO> groupQuantities(List<Map<String, Object>> rows,
                                                           Function<Map<String, Object>, K> groupKey) {
        Map<K, QuantityBreakdownDTO> result = new HashMap<>();
        rows.stream().collect(Collectors.groupingBy(groupKey))
                .forEach((key, group) -> result.put(key, buildQuantityBreakdown(group)));
        return result;
    }

    // ====================== 報表増強 (顧客貢献度 / 品目マージン / 銅価連動) ======================

    /** 銅価連動チャートの対象カテゴリ */
    private static final String COPPER_CATEGORY = "銅類";

    /**
     * 顧客貢献度ランキング。
     * 口径: PURCHASE のみ・VOID除外（SQL側で保証、MapperSqlScopeTest でガード）。
     * sharePercent は期間仕入総額（aggregateSummary と同一口径）に対する構成比。
     */
    public List<ReportStatsDTO.CustomerContribution> getCustomerContribution(
            LocalDate dateFrom, LocalDate dateTo, int limit) {
        if (dateFrom == null || dateTo == null || dateFrom.isAfter(dateTo)) return List.of();
        LocalDateTime dtFrom = dateFrom.atStartOfDay();
        LocalDateTime dtTo = dateTo.plusDays(1).atStartOfDay();

        List<Map<String, Object>> rows = slipMapper.aggregateCustomerContribution(dtFrom, dtTo, limit);
        BigDecimal periodTotal = toBd(slipMapper.aggregateSummary(dtFrom, dtTo).get("total_amount"));
        Map<CustomerGroupKey, List<Map<String, Object>>> unitRowsByCustomer =
                slipItemMapper.aggregateCustomerUnitAnalysis(dtFrom, dtTo).stream()
                        .collect(Collectors.groupingBy(this::customerGroupKey));

        List<ReportStatsDTO.CustomerContribution> result = new ArrayList<>();
        for (Map<String, Object> row : rows) {
            BigDecimal amount = toBd(row.get("total_amount"));
            BigDecimal weight = toBd(row.get("total_weight"));
            BigDecimal avg = weight.compareTo(BigDecimal.ZERO) > 0
                    ? amount.divide(weight, 2, RoundingMode.HALF_UP)
                    : null;
            BigDecimal share = periodTotal.compareTo(BigDecimal.ZERO) > 0
                    ? amount.multiply(BigDecimal.valueOf(100)).divide(periodTotal, 2, RoundingMode.HALF_UP)
                    : BigDecimal.ZERO;
            List<Map<String, Object>> unitRows = unitRowsByCustomer.getOrDefault(customerGroupKey(row), List.of());
            result.add(ReportStatsDTO.CustomerContribution.builder()
                    .customerId(customerGroupKey(row).customerId())
                    .customerName((String) row.get("customer_name"))
                    .plateNo(row.get("plate_no") != null ? (String) row.get("plate_no") : "")
                    .slipCount(toInt(row.get("slip_count")))
                    .totalAmount(amount)
                    .totalWeight(weight)
                    .avgUnitPrice(avg)
                    .sharePercent(share)
                    .quantityBreakdown(buildQuantityBreakdown(unitRows))
                    .unitAverages(buildUnitAverages(unitRows))
                    .excludedAmounts(buildExcludedAmounts(unitRows))
                    .build());
        }
        return result;
    }

    /**
     * 品目マージン分析。
     * 仕入側(PURCHASE)と売鉄側(SALE)を product_name（スナップショット意味論）で結合し、
     * margin = 売却平均単価 - 仕入平均単価（片側欠損・重量0は null-safe）。
     */
    public List<ReportStatsDTO.ProductMargin> getProductMargin(LocalDate dateFrom, LocalDate dateTo) {
        if (dateFrom == null || dateTo == null || dateFrom.isAfter(dateTo)) return List.of();
        LocalDateTime dtFrom = dateFrom.atStartOfDay();
        LocalDateTime dtTo = dateTo.plusDays(1).atStartOfDay();

        List<Map<String, Object>> purchaseRows = slipItemMapper.aggregateByProduct(dtFrom, dtTo);
        List<Map<String, Object>> saleRows = slipItemMapper.aggregateSaleByProduct(dtFrom, dtTo);
        Map<String, List<Map<String, Object>>> purchaseUnitRows = slipItemMapper
                .aggregateProductUnitAnalysis(dtFrom, dtTo, "PURCHASE").stream()
                .collect(Collectors.groupingBy(row -> (String) row.get("product_name")));
        Map<String, List<Map<String, Object>>> saleUnitRows = slipItemMapper
                .aggregateProductUnitAnalysis(dtFrom, dtTo, "SALE").stream()
                .collect(Collectors.groupingBy(row -> (String) row.get("product_name")));

        Map<String, Map<String, Object>> saleByName = new LinkedHashMap<>();
        for (Map<String, Object> row : saleRows) {
            String name = (String) row.get("product_name");
            if (name != null) saleByName.put(name, row);
        }

        List<ReportStatsDTO.ProductMargin> result = new ArrayList<>();
        // 仕入側（金額降順ソート済み）を基準に結合
        for (Map<String, Object> pRow : purchaseRows) {
            String name = (String) pRow.get("product_name");
            if (name == null) continue;
            Map<String, Object> sRow = saleByName.remove(name);
            result.add(buildMargin(name, pRow, sRow,
                    purchaseUnitRows.getOrDefault(name, List.of()), saleUnitRows.getOrDefault(name, List.of())));
        }
        // 売鉄のみの品目を末尾に追加
        for (Map.Entry<String, Map<String, Object>> e : saleByName.entrySet()) {
            result.add(buildMargin(e.getKey(), null, e.getValue(),
                    List.of(), saleUnitRows.getOrDefault(e.getKey(), List.of())));
        }
        return result;
    }

    private ReportStatsDTO.ProductMargin buildMargin(String name,
                                                     Map<String, Object> pRow,
                                                     Map<String, Object> sRow,
                                                     List<Map<String, Object>> purchaseUnitRows,
                                                     List<Map<String, Object>> saleUnitRows) {
        BigDecimal pWeight = pRow != null ? toBd(pRow.get("total_weight")) : null;
        BigDecimal pAmount = pRow != null ? toBd(pRow.get("total_amount")) : null;
        BigDecimal sWeight = sRow != null ? toBd(sRow.get("total_weight")) : null;
        BigDecimal sAmount = sRow != null ? toBd(sRow.get("total_amount")) : null;
        BigDecimal pAvg = avgPrice(pAmount, pWeight);
        BigDecimal sAvg = avgPrice(sAmount, sWeight);
        BigDecimal margin = (pAvg != null && sAvg != null) ? sAvg.subtract(pAvg) : null;
        return ReportStatsDTO.ProductMargin.builder()
                .productName(name)
                .purchaseWeight(pWeight)
                .purchaseAmount(pAmount)
                .purchaseAvgPrice(pAvg)
                .saleWeight(sWeight)
                .saleAmount(sAmount)
                .saleAvgPrice(sAvg)
                .margin(margin)
                .purchaseQuantityBreakdown(buildQuantityBreakdown(purchaseUnitRows))
                .saleQuantityBreakdown(buildQuantityBreakdown(saleUnitRows))
                .unitMargins(buildUnitMargins(purchaseUnitRows, saleUnitRows))
                .purchaseExcludedAmounts(buildExcludedAmounts(purchaseUnitRows))
                .saleExcludedAmounts(buildExcludedAmounts(saleUnitRows))
                .build();
    }

    /** 平均単価 = 金額 / 重量（どちらか欠損 or 重量0以下は null） */
    private BigDecimal avgPrice(BigDecimal amount, BigDecimal weight) {
        if (amount == null || weight == null || weight.compareTo(BigDecimal.ZERO) <= 0) return null;
        return amount.divide(weight, 2, RoundingMode.HALF_UP);
    }

    /**
     * 銅価×銅類仕入の日次連動系列。
     * copper_prices の日次建値（同日複数は最新採用）と、銅類カテゴリの
     * 日別仕入重量/金額（PURCHASE・VOID除外）を日付でマージする。
     */
    public List<ReportStatsDTO.CopperCorrelationPoint> getCopperCorrelation(
            LocalDate dateFrom, LocalDate dateTo) {
        if (dateFrom == null || dateTo == null || dateFrom.isAfter(dateTo)) return List.of();

        Map<LocalDate, BigDecimal> priceByDate = new HashMap<>();
        for (Map<String, Object> row : copperPriceMapper.findDailyLatestInRange(dateFrom, dateTo)) {
            LocalDate d = toLocalDate(row.get("price_date"));
            if (d != null) priceByDate.put(d, toBd(row.get("price")));
        }

        Map<LocalDate, List<Map<String, Object>>> unitRowsByDate = slipItemMapper
                .aggregateCategoryDailyUnitAnalysis(dateFrom.atStartOfDay(), dateTo.plusDays(1).atStartOfDay(),
                        "PURCHASE", COPPER_CATEGORY).stream()
                .collect(Collectors.groupingBy(row -> toLocalDate(row.get("tx_date"))));
        Map<LocalDate, Map<String, Object>> purchaseByDate = new HashMap<>();
        List<Map<String, Object>> dailyRows = slipItemMapper.aggregateCategoryDaily(
                dateFrom.atStartOfDay(), dateTo.plusDays(1).atStartOfDay(), COPPER_CATEGORY);
        for (Map<String, Object> row : dailyRows) {
            LocalDate d = toLocalDate(row.get("tx_date"));
            if (d != null) purchaseByDate.put(d, row);
        }

        List<ReportStatsDTO.CopperCorrelationPoint> result = new ArrayList<>();
        for (LocalDate d = dateFrom; !d.isAfter(dateTo); d = d.plusDays(1)) {
            Map<String, Object> pRow = purchaseByDate.get(d);
            List<Map<String, Object>> unitRows = unitRowsByDate.getOrDefault(d, List.of());
            result.add(ReportStatsDTO.CopperCorrelationPoint.builder()
                    .date(d.toString())
                    .copperPrice(priceByDate.get(d))
                    .purchaseWeight(pRow != null ? toBd(pRow.get("total_weight")) : BigDecimal.ZERO)
                    .purchaseAmount(pRow != null ? toBd(pRow.get("total_amount")) : BigDecimal.ZERO)
                    .quantityBreakdown(buildQuantityBreakdown(unitRows))
                    .excludedAmounts(buildExcludedAmounts(unitRows))
                    .build());
        }
        return result;
    }

    // customer_idが同じでも、現行SQLと同じ表示名の複合キーを保持する。
    // 名前だけでは同名の別顧客が混ざり、IDだけでは未設定の旧伝票が混ざる。
    private record CustomerGroupKey(Long customerId, String customerName) { }

    private CustomerGroupKey customerGroupKey(Map<String, Object> row) {
        Long customerId = row.get("customer_id") instanceof Number id ? id.longValue() : null;
        return new CustomerGroupKey(customerId, (String) row.get("customer_name"));
    }

    private List<ReportStatsDTO.UnitAverage> buildUnitAverages(List<Map<String, Object>> rows) {
        return rows.stream().filter(row -> row.get("unit") != null)
                .sorted(Comparator.comparing(row -> (String) row.get("unit")))
                .map(row -> {
                    BigDecimal quantity = toBd(row.get("quantity"));
                    BigDecimal amount = toBd(row.get("amount_with_quantity"));
                    return ReportStatsDTO.UnitAverage.builder()
                            .unit((String) row.get("unit"))
                            .quantity(quantity)
                            .amountWithQuantity(amount)
                            .avgUnitPrice(avgPrice(amount, quantity))
                            .build();
                }).toList();
    }

    private ReportStatsDTO.ExcludedAmounts buildExcludedAmounts(List<Map<String, Object>> rows) {
        BigDecimal zeroQuantity = BigDecimal.ZERO;
        BigDecimal unknownUnit = BigDecimal.ZERO;
        for (Map<String, Object> row : rows) {
            zeroQuantity = zeroQuantity.add(toBd(row.get("zero_quantity_amount")));
            unknownUnit = unknownUnit.add(toBd(row.get("unknown_unit_amount")));
        }
        return new ReportStatsDTO.ExcludedAmounts(zeroQuantity, unknownUnit);
    }

    private List<ReportStatsDTO.UnitMargin> buildUnitMargins(List<Map<String, Object>> purchaseRows,
                                                             List<Map<String, Object>> saleRows) {
        Map<String, ReportStatsDTO.UnitAverage> purchase = buildUnitAverages(purchaseRows).stream()
                .collect(Collectors.toMap(ReportStatsDTO.UnitAverage::getUnit, Function.identity()));
        Map<String, ReportStatsDTO.UnitAverage> sale = buildUnitAverages(saleRows).stream()
                .collect(Collectors.toMap(ReportStatsDTO.UnitAverage::getUnit, Function.identity()));
        Set<String> units = new TreeSet<>(purchase.keySet());
        units.addAll(sale.keySet());
        return units.stream().map(unit -> {
            ReportStatsDTO.UnitAverage p = purchase.get(unit);
            ReportStatsDTO.UnitAverage saleUnit = sale.get(unit);
            BigDecimal pAvg = p != null ? p.getAvgUnitPrice() : null;
            BigDecimal sAvg = saleUnit != null ? saleUnit.getAvgUnitPrice() : null;
            return ReportStatsDTO.UnitMargin.builder()
                    .unit(unit)
                    .purchaseQuantity(p != null ? p.getQuantity() : null)
                    .purchaseAmountWithQuantity(p != null ? p.getAmountWithQuantity() : null)
                    .purchaseAvgPrice(pAvg)
                    .saleQuantity(saleUnit != null ? saleUnit.getQuantity() : null)
                    .saleAmountWithQuantity(saleUnit != null ? saleUnit.getAmountWithQuantity() : null)
                    .saleAvgPrice(sAvg)
                    .margin(pAvg != null && sAvg != null ? sAvg.subtract(pAvg) : null)
                    .build();
        }).toList();
    }

    // ====================== 共通ユーティリティ ======================

    /** 複数伝票の明細を IN 句で一括ロード（N+1回避） */
    private void loadItemsBatch(java.util.List<Slip> slips) {
        if (slips == null || slips.isEmpty()) return;
        java.util.List<Long> ids = slips.stream().map(Slip::getId).collect(Collectors.toList());
        LambdaQueryWrapper<SlipItem> wrapper = new LambdaQueryWrapper<>();
        wrapper.in(SlipItem::getSlipId, ids).orderByAsc(SlipItem::getLineNo);
        Map<Long, java.util.List<SlipItem>> byId = slipItemMapper.selectList(wrapper).stream()
                .collect(Collectors.groupingBy(SlipItem::getSlipId));
        slips.forEach(s -> s.setItems(byId.getOrDefault(s.getId(), java.util.List.of())));
    }

    private void loadItems(Slip slip) {
        LambdaQueryWrapper<SlipItem> wrapper = new LambdaQueryWrapper<>();
        wrapper.eq(SlipItem::getSlipId, slip.getId())
               .orderByAsc(SlipItem::getLineNo);
        slip.setItems(slipItemMapper.selectList(wrapper));
    }

    private BigDecimal sumAmount(List<Slip> slips) {
        return slips.stream()
                .map(Slip::getTotalAmount)
                .filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private BigDecimal sumWeight(List<Slip> slips) {
        return slips.stream()
                .map(Slip::getTotalNetWeight)
                .filter(Objects::nonNull)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private List<Map<String, Object>> aggregateByProduct(List<Slip> slips) {
        return slips.stream()
                .flatMap(slip -> slip.getItems().stream())
                .filter(item -> item.getProductName() != null)
                .collect(Collectors.groupingBy(SlipItem::getProductName))
                .entrySet().stream()
                .map(entry -> {
                    BigDecimal weight = entry.getValue().stream()
                            .map(SlipItem::getNetWeight)
                            .filter(w -> w != null)
                            .reduce(BigDecimal.ZERO, BigDecimal::add);
                    BigDecimal amount = entry.getValue().stream()
                            .map(SlipItem::getAmount)
                            .filter(a -> a != null)
                            .reduce(BigDecimal.ZERO, BigDecimal::add);
                    return Map.<String, Object>of(
                            "productName", entry.getKey(),
                            "totalWeight", weight,
                            "totalAmount", amount,
                            "count", entry.getValue().size(),
                            "transactionCount", entry.getValue().size()
                    );
                })
                .sorted((m1, m2) -> ((BigDecimal) m2.get("totalAmount")).compareTo((BigDecimal) m1.get("totalAmount")))
                .collect(Collectors.toList());
    }

    /** Map値 → BigDecimal 安全変換 */
    private BigDecimal toBd(Object obj) {
        if (obj == null) return BigDecimal.ZERO;
        if (obj instanceof BigDecimal) return (BigDecimal) obj;
        if (obj instanceof Number) return BigDecimal.valueOf(((Number) obj).doubleValue());
        return BigDecimal.ZERO;
    }

    /** Map値 → int 安全変換 */
    private int toInt(Object obj) {
        if (obj == null) return 0;
        if (obj instanceof Number) return ((Number) obj).intValue();
        return 0;
    }

    /** Map値 → LocalDate 安全変換 */
    private LocalDate toLocalDate(Object obj) {
        if (obj instanceof java.sql.Date) return ((java.sql.Date) obj).toLocalDate();
        if (obj instanceof LocalDate) return (LocalDate) obj;
        return null;
    }

    /**
     * VBA仕入統計同期用: 日付×商品の重量マトリクスを返す。
     * 返却形式: { "products": ["鉄くず",...], "rows": [{"date":"2026-03-01","weights":{"鉄くず":123.5,...}}, ...] }
     */
    public Map<String, Object> getShiireMatrix(LocalDate dateFrom, LocalDate dateTo) {
        LocalDateTime dtFrom = dateFrom.atStartOfDay();
        LocalDateTime dtTo = dateTo.plusDays(1).atStartOfDay();

        List<Map<String, Object>> raw = slipItemMapper.aggregateByDateAndProduct(dtFrom, dtTo);

        // Collect all product names
        Set<String> productSet = new LinkedHashSet<>();
        // Build date -> {product -> weight} map
        Map<String, Map<String, Object>> dateMap = new LinkedHashMap<>();

        for (Map<String, Object> row : raw) {
            LocalDate txDate = toLocalDate(row.get("tx_date"));
            String productName = (String) row.get("product_name");
            BigDecimal weight = toBigDecimal(row.get("total_weight"));

            if (txDate == null || productName == null) continue;

            productSet.add(productName);
            String dateKey = txDate.toString();
            dateMap.computeIfAbsent(dateKey, k -> new LinkedHashMap<>())
                   .put(productName, weight);
        }

        // Build response
        List<Map<String, Object>> rows = new ArrayList<>();
        for (Map.Entry<String, Map<String, Object>> entry : dateMap.entrySet()) {
            Map<String, Object> rowData = new LinkedHashMap<>();
            rowData.put("date", entry.getKey());
            rowData.put("weights", entry.getValue());
            rows.add(rowData);
        }

        Map<String, Object> result = new LinkedHashMap<>();
        result.put("products", new ArrayList<>(productSet));
        result.put("rows", rows);
        return result;
    }

    private BigDecimal toBigDecimal(Object obj) {
        if (obj instanceof BigDecimal) return (BigDecimal) obj;
        if (obj instanceof Number) return BigDecimal.valueOf(((Number) obj).doubleValue());
        return BigDecimal.ZERO;
    }
}
