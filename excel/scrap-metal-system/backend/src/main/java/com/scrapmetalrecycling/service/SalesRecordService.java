package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.SalesRecordDTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.mapper.SalesRecordMapper;
import com.scrapmetalrecycling.util.FiscalYearUtil;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;

/**
 * 売鉄記録（F8-B4）。Excel の「売鉄記録」シートを置き換えるための読み取り専用サービス。
 *
 * <p><b>クラス全体が {@code readOnly}</b>。このページは見るだけで、金額の訂正は
 * 元の伝票を直す経路しかない（歴史データを書き換えないという業主の決定）。</p>
 *
 * <p>母数は {@link SalesRecordMapper} の売り判定に従う。ダッシュボードの売上カード
 * （slip_type だけを見る）とは<b>母数が違う</b>ので、画面に注記を出すこと。</p>
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SalesRecordService {

    private final SalesRecordMapper salesRecordMapper;

    /**
     * 買い手判定で歴史を救済する境界。この日<b>以降</b>は伝票の取引区分が権威。
     * 2026-09-01 は財年の起点であり、本番データを作り直す日でもある。
     */
    @Value("${app.sales-record.judgment-epoch:2026-09-01T00:00:00}")
    private String judgmentEpochRaw;

    private LocalDateTime epoch() {
        return LocalDateTime.parse(judgmentEpochRaw);
    }

    // ================================================================
    // 期間の解決
    // ================================================================

    /** 期間指定: fiscalYear が来ればそれ、月指定があればその月、無ければ今の年度 */
    public LocalDateTime[] resolveRange(Integer fiscalYear, Integer year, Integer month) {
        if (year != null && month != null) {
            return new LocalDateTime[]{
                    FiscalYearUtil.monthStart(year, month),
                    FiscalYearUtil.monthEndExclusive(year, month)};
        }
        int fy = fiscalYear != null ? fiscalYear : FiscalYearUtil.fiscalYearOf(LocalDate.now());
        return new LocalDateTime[]{FiscalYearUtil.fiscalStart(fy), FiscalYearUtil.fiscalEndExclusive(fy)};
    }

    // ================================================================
    // 明細一覧
    // ================================================================

    public Map<String, Object> listRows(LocalDateTime from, LocalDateTime to,
                                        Long customerId, String productName,
                                        int page, int size) {
        int safeSize = Math.max(1, Math.min(size, 500));
        int offset = Math.max(0, page) * safeSize;
        List<Map<String, Object>> raw = salesRecordMapper.findRows(
                from, to, epoch(), customerId, emptyToNull(productName), safeSize, offset);
        long total = salesRecordMapper.countRows(from, to, epoch(), customerId, emptyToNull(productName));

        List<SalesRecordDTO.Row> rows = new ArrayList<>(raw.size());
        for (Map<String, Object> m : raw) {
            rows.add(SalesRecordDTO.Row.builder()
                    .slipId(num(m.get("slip_id")) == null ? null : num(m.get("slip_id")).longValue())
                    .slipNo(intOrNull(m.get("slip_no")))
                    .transactionDate(dt(m.get("transaction_date")))
                    .customerId(num(m.get("customer_id")) == null ? null : num(m.get("customer_id")).longValue())
                    .customerName(str(m.get("customer_name")))
                    .lineNo(intOrNull(m.get("line_no")))
                    .productName(str(m.get("product_name")))
                    .category(str(m.get("category")))
                    .grossWeight(dec(m.get("gross_weight")))
                    .emptyWeight(dec(m.get("empty_weight")))
                    .dustRate(dec(m.get("dust_rate")))
                    .dustDeduction(dec(m.get("dust_deduction")))
                    .weightDeduction(dec(m.get("weight_deduction")))
                    .netWeight(dec(m.get("net_weight")))
                    .recordedUnit(str(m.get("recorded_unit")))
                    .unitPrice(dec(m.get("unit_price")))
                    .priceTaxMode(com.scrapmetalrecycling.util.PriceTaxMode.normalize((String) m.get("price_tax_mode")))
                    .amount(dec(m.get("amount")))
                    .taxRate(dec(m.get("tax_rate")))
                    .explicitSale("SALE".equals(str(m.get("slip_type"))))
                    .build());
        }
        Map<String, Object> out = new HashMap<>();
        out.put("list", rows);
        out.put("total", total);
        out.put("page", page);
        out.put("size", safeSize);
        out.put("totalPages", safeSize > 0 ? (total + safeSize - 1) / safeSize : 0);
        return out;
    }

    // ================================================================
    // 集計
    // ================================================================

    public SalesRecordDTO.Summary summary(LocalDateTime from, LocalDateTime to) {
        Map<String, Object> m = salesRecordMapper.findSummary(from, to, epoch());
        BigDecimal incl = dec(m.get("total_incl_tax"));
        BigDecimal tax = dec(m.get("tax_amount"));
        UnitAnalysis analysis = new UnitAnalysis();
        salesRecordMapper.findSummaryQuantities(from, to, epoch()).forEach(analysis::add);
        return SalesRecordDTO.Summary.builder()
                .quantityBreakdown(analysis.quantities())
                .taxBasisGroups(analysis.taxGroups())
                .slipCount(longOf(m.get("slip_count")))
                .totalInclTax(incl)
                .taxAmount(tax)
                // 税抜 = 税込 − 消費税。伝票の確定値どうしの引き算なので、
                // 内税/外税のどちらでも正しい（率からの逆算はしない）
                .totalExclTax(nz(incl).subtract(nz(tax)))
                .netWeight(dec(m.get("net_weight")))
                .rescuedCount(longOf(m.get("rescued_count")))
                .build();
    }

    public List<SalesRecordDTO.ByCustomer> byCustomer(LocalDateTime from, LocalDateTime to) {
        Map<Long, UnitAnalysis> analyses = groupQuantities(
                salesRecordMapper.findCustomerQuantities(from, to, epoch()),
                m -> num(m.get("customer_id")) == null ? null : num(m.get("customer_id")).longValue());
        List<SalesRecordDTO.ByCustomer> out = new ArrayList<>();
        for (Map<String, Object> m : salesRecordMapper.findByCustomer(from, to, epoch())) {
            Long customerId = num(m.get("customer_id")) == null ? null : num(m.get("customer_id")).longValue();
            UnitAnalysis analysis = analyses.getOrDefault(customerId, new UnitAnalysis());
            out.add(SalesRecordDTO.ByCustomer.builder()
                    .quantityBreakdown(analysis.quantities())
                    .taxBasisGroups(analysis.taxGroups())
                    .customerId(num(m.get("customer_id")) == null ? null : num(m.get("customer_id")).longValue())
                    .customerName(str(m.get("customer_name")))
                    .slipCount(longOf(m.get("slip_count")))
                    .totalInclTax(dec(m.get("total_incl_tax")))
                    .netWeight(dec(m.get("net_weight")))
                    .lastDate(dt(m.get("last_date")))
                    .build());
        }
        return out;
    }

    public List<SalesRecordDTO.ByProduct> byProduct(LocalDateTime from, LocalDateTime to) {
        Map<String, UnitAnalysis> analyses = groupQuantities(
                salesRecordMapper.findProductQuantities(from, to, epoch()), m -> str(m.get("product_name")));
        List<SalesRecordDTO.ByProduct> out = new ArrayList<>();
        for (Map<String, Object> m : salesRecordMapper.findByProduct(from, to, epoch())) {
            long lines = longOf(m.get("line_count"));
            long legacy = longOf(m.get("legacy_inclusive_lines"));
            BigDecimal weight = nz(dec(m.get("net_weight")));
            BigDecimal amount = nz(dec(m.get("line_amount")));
            UnitAnalysis analysis = analyses.getOrDefault(str(m.get("product_name")), new UnitAnalysis());
            out.add(SalesRecordDTO.ByProduct.builder()
                    .quantityBreakdown(analysis.quantities())
                    .taxBasisGroups(analysis.taxGroups())
                    .productName(str(m.get("product_name")))
                    .category(str(m.get("category")))
                    .lineCount(lines)
                    .netWeight(weight)
                    .lineAmount(amount)
                    .avgUnitPrice(weight.signum() == 0 ? null
                            : amount.divide(weight, 2, RoundingMode.HALF_UP))
                    // 旧内税(税込単価)と外税(税抜単価)が同じ品目に混ざっているか
                    .mixedTax(legacy > 0 && legacy < lines)
                    .build());
        }
        return out;
    }

    /** 財年12ヶ月ぶん。データの無い月も 0 で埋めて返す（グラフが飛ばないように） */
    public List<SalesRecordDTO.MonthlyPoint> monthly(int fiscalYear) {
        LocalDateTime from = FiscalYearUtil.fiscalStart(fiscalYear);
        LocalDateTime to = FiscalYearUtil.fiscalEndExclusive(fiscalYear);
        Map<LocalDateTime, UnitAnalysis> analyses = groupQuantities(
                salesRecordMapper.findMonthlyQuantities(from, to, epoch()), m -> dt(m.get("ym")));
        Map<String, Map<String, Object>> byYm = new HashMap<>();
        for (Map<String, Object> m : salesRecordMapper.findMonthly(from, to, epoch())) {
            LocalDateTime ym = dt(m.get("ym"));
            if (ym != null) byYm.put(ym.getYear() + "-" + ym.getMonthValue(), m);
        }
        List<SalesRecordDTO.MonthlyPoint> out = new ArrayList<>(12);
        for (int i = 0; i < 12; i++) {
            LocalDate d = FiscalYearUtil.fiscalMonthAt(fiscalYear, i);
            Map<String, Object> m = byYm.get(d.getYear() + "-" + d.getMonthValue());
            UnitAnalysis analysis = analyses.getOrDefault(d.atStartOfDay(), new UnitAnalysis());
            out.add(SalesRecordDTO.MonthlyPoint.builder()
                    .quantityBreakdown(analysis.quantities())
                    .taxBasisGroups(analysis.taxGroups())
                    .year(d.getYear())
                    .month(d.getMonthValue())
                    .fiscalIndex(i)
                    .slipCount(m == null ? 0 : longOf(m.get("slip_count")))
                    .totalInclTax(m == null ? BigDecimal.ZERO : nz(dec(m.get("total_incl_tax"))))
                    .netWeight(m == null ? BigDecimal.ZERO : nz(dec(m.get("net_weight"))))
                    .build());
        }
        return out;
    }

    /** 取りこぼし警告。件数が 0 でも epoch は返す（画面に境界を明示するため） */
    public SalesRecordDTO.Warnings warnings(LocalDateTime from, LocalDateTime to) {
        List<SalesRecordDTO.MisclassifiedSlip> mis = new ArrayList<>();
        BigDecimal amount = BigDecimal.ZERO;
        for (Map<String, Object> m : salesRecordMapper.findMisclassifiedAfterEpoch(epoch())) {
            BigDecimal a = nz(dec(m.get("total_amount")));
            amount = amount.add(a);
            mis.add(SalesRecordDTO.MisclassifiedSlip.builder()
                    .slipId(num(m.get("id")) == null ? null : num(m.get("id")).longValue())
                    .slipNo(intOrNull(m.get("slip_no")))
                    .transactionDate(dt(m.get("transaction_date")))
                    .customerName(str(m.get("customer_name")))
                    .totalAmount(a)
                    .build());
        }
        return SalesRecordDTO.Warnings.builder()
                .misclassified(mis)
                .misclassifiedAmount(amount)
                .unlinkedSaleCount(salesRecordMapper.countUnlinkedSaleSlips(from, to))
                .epoch(judgmentEpochRaw)
                .build();
    }

    // ================================================================
    // 変換ヘルパ
    // ================================================================

    private static <K> Map<K, UnitAnalysis> groupQuantities(
            List<Map<String, Object>> rows, Function<Map<String, Object>, K> identity) {
        // HashMap deliberately retains null customer/product identities used by the legacy GROUP BY.
        Map<K, UnitAnalysis> groups = new HashMap<>();
        for (Map<String, Object> row : rows) {
            groups.computeIfAbsent(identity.apply(row), ignored -> new UnitAnalysis()).add(row);
        }
        return groups;
    }

    private static final class UnitAnalysis {
        private final Map<String, BigDecimal> quantities = new TreeMap<>();
        private final Map<String, TaxAnalysis> taxGroups = new TreeMap<>();
        private long unknownRows;
        private long missingSlips;

        void add(Map<String, Object> row) {
            String unit = str(row.get("recorded_unit"));
            BigDecimal quantity = nz(dec(row.get("quantity")));
            if (unit != null) quantities.merge(unit, quantity, BigDecimal::add);
            unknownRows += longOf(row.get("unknown_unit_rows"));
            missingSlips += longOf(row.get("missing_detail_slips"));
            taxGroups.computeIfAbsent(str(row.get("tax_basis")), ignored -> new TaxAnalysis()).add(row);
        }

        QuantityBreakdownDTO quantities() {
            return QuantityBreakdownDTO.builder()
                    .quantities(quantities.entrySet().stream().map(entry -> QuantityBreakdownDTO.Quantity.builder()
                            .unit(entry.getKey()).quantity(entry.getValue()).build()).toList())
                    .unknownUnitRows(unknownRows).missingDetailSlips(missingSlips).build();
        }

        List<SalesRecordDTO.TaxBasisGroup> taxGroups() {
            return taxGroups.entrySet().stream().map(entry -> SalesRecordDTO.TaxBasisGroup.builder()
                    .taxBasis(entry.getKey()).unitAverages(entry.getValue().averages())
                    .excludedAmounts(ReportStatsDTO.ExcludedAmounts.builder()
                            .zeroQuantityAmount(entry.getValue().zeroQuantityAmount)
                            .unknownUnitAmount(entry.getValue().unknownUnitAmount).build()).build()).toList();
        }
    }

    private static final class TaxAnalysis {
        private final Map<String, BigDecimal> quantities = new TreeMap<>();
        private final Map<String, BigDecimal> amounts = new TreeMap<>();
        private BigDecimal zeroQuantityAmount = BigDecimal.ZERO;
        private BigDecimal unknownUnitAmount = BigDecimal.ZERO;

        void add(Map<String, Object> row) {
            String unit = str(row.get("recorded_unit"));
            if (unit != null) {
                quantities.merge(unit, nz(dec(row.get("quantity"))), BigDecimal::add);
                amounts.merge(unit, nz(dec(row.get("amount_with_quantity"))), BigDecimal::add);
            }
            zeroQuantityAmount = zeroQuantityAmount.add(nz(dec(row.get("zero_quantity_amount"))));
            unknownUnitAmount = unknownUnitAmount.add(nz(dec(row.get("unknown_unit_amount"))));
        }

        List<ReportStatsDTO.UnitAverage> averages() {
            return quantities.entrySet().stream().map(entry -> {
                BigDecimal quantity = entry.getValue();
                BigDecimal amount = amounts.get(entry.getKey());
                return ReportStatsDTO.UnitAverage.builder().unit(entry.getKey()).quantity(quantity)
                        .amountWithQuantity(amount).avgUnitPrice(quantity.signum() <= 0 ? null
                                : amount.divide(quantity, 2, RoundingMode.HALF_UP)).build();
            }).toList();
        }
    }

    private static String emptyToNull(String s) {
        return (s == null || s.isBlank()) ? null : s.trim();
    }

    private static String str(Object o) {
        return o == null ? null : o.toString();
    }

    private static Number num(Object o) {
        return o instanceof Number n ? n : null;
    }

    private static Integer intOrNull(Object o) {
        Number n = num(o);
        return n == null ? null : n.intValue();
    }

    private static long longOf(Object o) {
        Number n = num(o);
        return n == null ? 0L : n.longValue();
    }

    /** Map 経由の日時は java.sql.Timestamp で来る（素のキャストは ClassCastException） */
    private static LocalDateTime dt(Object o) {
        if (o == null) return null;
        if (o instanceof LocalDateTime l) return l;
        if (o instanceof java.sql.Timestamp t) return t.toLocalDateTime();
        if (o instanceof java.time.OffsetDateTime odt) return odt.toLocalDateTime();
        return null;
    }

    private static BigDecimal dec(Object o) {
        if (o == null) return null;
        if (o instanceof BigDecimal b) return b;
        if (o instanceof Number n) return BigDecimal.valueOf(n.doubleValue());
        return null;
    }

    private static BigDecimal nz(BigDecimal b) {
        return b == null ? BigDecimal.ZERO : b;
    }
}
