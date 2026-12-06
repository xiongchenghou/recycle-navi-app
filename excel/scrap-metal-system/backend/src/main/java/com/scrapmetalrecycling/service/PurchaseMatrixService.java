package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.dto.LedgerAnalyticsDTO;
import com.scrapmetalrecycling.dto.PurchaseMatrixDTO;
import com.scrapmetalrecycling.dto.QuantityBreakdownDTO;
import com.scrapmetalrecycling.dto.ReportStatsDTO;
import com.scrapmetalrecycling.mapper.PurchaseMatrixMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.TemporalAdjusters;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 仕入記録の升目集計（設計 §B）。データ源は {@code cash_ledger_entries} そのもの
 * ——「行=期間・列=品目」の升目は、出納帳の行を外す/補記入するだけで自動的に増減する。
 * 連動コードは書かない（設計 §4）。
 */
@Service
@RequiredArgsConstructor
public class PurchaseMatrixService {

    private static final Set<String> GRANULARITIES = Set.of("day", "week", "month", "year");

    private final PurchaseMatrixMapper mapper;

    /**
     * 二重計上の判定は<b>ここに書かない</b>。{@code /ledger} が「要人手確認」として使っている
     * {@link CashManagementService#getLedgerMisfiled} をそのまま呼ぶ —— 判定(伝票が売り /
     * 相手が売り先)を書き写すと、片方だけ直る事故の型になる(CLAUDE.md「作廃伝票の防護」と同じ理由)。
     *
     * <p>⚠️ 逆向きの代償: あちらに門(残高開示の制限など)が付くとこの画面も巻き添えになる。
     * {@code CashManagementService.getLedgerMisfiled} 側にも相互参照のコメントを置いてある。</p>
     */
    private final CashManagementService cashManagementService;

    /**
     * 印刷済み・出納帳未記入の伝票の崖(floor)。{@code CashManagementService.pendingFloorDate}
     * と同じ設定キーをそのまま使う —— Excel一括移行データの崖という同じ業務上の定数を
     * 機能ごとに別の設定値へ分裂させない。
     */
    @org.springframework.beans.factory.annotation.Value("${app.cash.pending-floor-date:2026-04-01}")
    private String pendingFloorDate = "2026-04-01";

    @Transactional(readOnly = true)
    public PurchaseMatrixDTO.MatrixResponse buildMatrix(LocalDate dateFrom, LocalDate dateTo, String granularity) {
        validateGranularity(granularity);

        List<Map<String, Object>> raw = mapper.findMatrixRows(dateFrom, dateTo, granularity);

        // その期間に取引のあった品目だけを、金額降順で並べる（裁定14）
        Map<String, BigDecimal> productAmountTotals = new LinkedHashMap<>();
        Map<String, BigDecimal> productWeightTotals = new LinkedHashMap<>();
        Map<String, String> productUnits = new LinkedHashMap<>();
        // findMatrixRows は bucket, product_name, unit の3キーでGROUP BYしているため、
        // 同じ (bucket, product) が unit 違いで複数行返ることがある（kg と 本 の混在等）。
        // その品目に unit が2種以上出現したら記録しておき、avgUnitPrice を null に倒す。
        Set<String> mixedUnitProducts = new HashSet<>();
        Map<String, Map<String, PurchaseMatrixDTO.Cell>> byBucket = new LinkedHashMap<>();
        Map<String, LocalDate[]> bucketBoundsByLabel = new LinkedHashMap<>();

        for (Map<String, Object> row : raw) {
            String bucket = String.valueOf(row.get("bucket"));
            String product = String.valueOf(row.get("product_name"));
            String unit = String.valueOf(row.get("unit"));
            int count = ((Number) row.get("line_count")).intValue();
            BigDecimal weight = toBigDecimal(row.get("total_weight"));
            BigDecimal amount = toBigDecimal(row.get("total_amount"));

            // (bucket, product) が unit 違いで再来したら上書きではなく加算する
            Map<String, PurchaseMatrixDTO.Cell> bucketCells = byBucket.computeIfAbsent(bucket, k -> new LinkedHashMap<>());
            bucketCells.put(product, mergeCell(bucketCells.get(product), weight, amount, count));

            productAmountTotals.merge(product, amount, BigDecimal::add);
            productWeightTotals.merge(product, weight, BigDecimal::add);
            String priorUnit = productUnits.putIfAbsent(product, unit);
            if (priorUnit != null && !priorUnit.equals(unit)) {
                mixedUnitProducts.add(product);
            }

            bucketBoundsByLabel.computeIfAbsent(bucket, k -> bucketBoundsForRepresentativeDate(row, granularity));
        }

        List<String> products = new ArrayList<>(new LinkedHashSet<>(productAmountTotals.keySet()));
        products.sort((a, b) -> productAmountTotals.get(b).compareTo(productAmountTotals.get(a)));

        // 単価を出してよい品目（kg かつ単位の混在が無い）。⚠️ mixedUnitProducts は上のループが
        // 終わるまで確定しないので、単価の充填は必ずここから先（第2パス）で行う。
        Set<String> unitPriceEligible = new HashSet<>();
        for (String product : productUnits.keySet()) {
            if ("kg".equals(productUnits.get(product)) && !mixedUnitProducts.contains(product)) {
                unitPriceEligible.add(product);
            }
        }

        List<PurchaseMatrixDTO.Row> rows = new ArrayList<>();
        BigDecimal grandWeight = BigDecimal.ZERO;
        BigDecimal grandAmount = BigDecimal.ZERO;
        int grandCount = 0;
        // 行・全体の単価は kg 品目だけで積む（分子・分母の両方から非kg品目を外す。
        // 片方だけ外すと「タイヤの金額が鉄の重量で割られる」)
        BigDecimal grandKgWeight = BigDecimal.ZERO;
        BigDecimal grandKgAmount = BigDecimal.ZERO;
        for (Map.Entry<String, Map<String, PurchaseMatrixDTO.Cell>> e : byBucket.entrySet()) {
            BigDecimal rowWeight = BigDecimal.ZERO;
            BigDecimal rowAmount = BigDecimal.ZERO;
            int rowCount = 0;
            BigDecimal rowKgWeight = BigDecimal.ZERO;
            BigDecimal rowKgAmount = BigDecimal.ZERO;
            for (Map.Entry<String, PurchaseMatrixDTO.Cell> ce : e.getValue().entrySet()) {
                PurchaseMatrixDTO.Cell c = ce.getValue();
                rowWeight = rowWeight.add(c.getWeight());
                rowAmount = rowAmount.add(c.getAmount());
                rowCount += c.getCount();
                if (unitPriceEligible.contains(ce.getKey())) {
                    rowKgWeight = rowKgWeight.add(c.getWeight());
                    rowKgAmount = rowKgAmount.add(c.getAmount());
                    c.setAvgUnitPrice(divideOrNull(c.getAmount(), c.getWeight()));
                }
            }
            LocalDate[] bounds = bucketBoundsByLabel.get(e.getKey());
            rows.add(PurchaseMatrixDTO.Row.builder()
                    .bucketLabel(e.getKey())
                    .bucketStart(bounds[0])
                    .bucketEnd(bounds[1])
                    .cells(e.getValue())
                    .totalWeight(rowWeight)
                    .totalAmount(rowAmount)
                    .totalCount(rowCount)
                    .avgUnitPrice(divideOrNull(rowKgAmount, rowKgWeight))
                    .build());
            grandWeight = grandWeight.add(rowWeight);
            grandAmount = grandAmount.add(rowAmount);
            grandCount += rowCount;
            grandKgWeight = grandKgWeight.add(rowKgWeight);
            grandKgAmount = grandKgAmount.add(rowKgAmount);
        }

        // 前期比（品目ごと + 全体）: 直前の同じ長さの期間と比較
        long windowDays = java.time.temporal.ChronoUnit.DAYS.between(dateFrom, dateTo) + 1;
        LocalDate prevTo = dateFrom.minusDays(1);
        LocalDate prevFrom = prevTo.minusDays(windowDays - 1);
        List<Map<String, Object>> prevRaw = mapper.findMatrixRows(prevFrom, prevTo, granularity);
        Map<String, BigDecimal> prevProductAmountTotals = new LinkedHashMap<>();
        BigDecimal prevGrandAmount = BigDecimal.ZERO;
        // 前期の「単価」も出す。⚠️ これが無いと単価表示のとき画面が嘘をつく ——
        // 数量が倍・単価据え置きの月は金額が +100% なので、単価が並ぶ表に +100% と出て
        // 「単価が倍になった」と読める。前期の単位も見て、kg 以外は分子分母の両方から外す。
        Map<String, BigDecimal> prevProductKgWeight = new LinkedHashMap<>();
        Map<String, BigDecimal> prevProductKgAmount = new LinkedHashMap<>();
        BigDecimal prevGrandKgWeight = BigDecimal.ZERO;
        BigDecimal prevGrandKgAmount = BigDecimal.ZERO;
        for (Map<String, Object> row : prevRaw) {
            String product = String.valueOf(row.get("product_name"));
            BigDecimal amount = toBigDecimal(row.get("total_amount"));
            prevProductAmountTotals.merge(product, amount, BigDecimal::add);
            prevGrandAmount = prevGrandAmount.add(amount);
            if ("kg".equals(String.valueOf(row.get("unit")))) {
                BigDecimal weight = toBigDecimal(row.get("total_weight"));
                prevProductKgWeight.merge(product, weight, BigDecimal::add);
                prevProductKgAmount.merge(product, amount, BigDecimal::add);
                prevGrandKgWeight = prevGrandKgWeight.add(weight);
                prevGrandKgAmount = prevGrandKgAmount.add(amount);
            }
        }

        // 品目→カテゴリ。窓は [prevFrom, dateTo] の和集合 —— 当期と前期で同じ対応表を使わないと
        // カテゴリの前期比が林檎と蜜柑の比較になる
        Set<String> categoryConflicts = new HashSet<>();
        Map<String, String> categoryOf =
                resolveCategories(mapper.findProductCategories(prevFrom, dateTo), categoryConflicts);

        List<PurchaseMatrixDTO.ProductTotal> productTotals = new ArrayList<>();
        for (String product : products) {
            BigDecimal weight = productWeightTotals.get(product);
            BigDecimal amount = productAmountTotals.get(product);
            String unit = productUnits.get(product);
            boolean eligible = unitPriceEligible.contains(product);
            BigDecimal avgUnitPrice = eligible ? divideOrNull(amount, weight) : null;
            // 前期の単価は「前期も kg で買っていた」ときだけ出す（当期が kg でも前期がタイヤなら比較不能）
            BigDecimal prevUnitPrice = eligible
                    ? divideOrNull(prevProductKgAmount.get(product), prevProductKgWeight.get(product))
                    : null;
            productTotals.add(PurchaseMatrixDTO.ProductTotal.builder()
                    .productName(product)
                    .unit(unit)
                    .totalWeight(weight)
                    .totalAmount(amount)
                    .avgUnitPrice(avgUnitPrice)
                    .unitPriceEligible(eligible)
                    .prevPeriodDeltaPct(prevPeriodDeltaPct(amount, prevProductAmountTotals.get(product)))
                    .prevPeriodUnitPriceDeltaPct(prevPeriodDeltaPct(avgUnitPrice, prevUnitPrice))
                    .category(categoryOf.getOrDefault(product, UNCLASSIFIED))
                    .categoryConflict(categoryConflicts.contains(product))
                    .build());
        }

        // カテゴリ別の合計。1品目=1カテゴリに解決してあるので
        // Σ categoryTotals == grand が構造的に成り立つ（前端に足させない — 重量は小数1桁で
        // 数百件を JS で足すと誤差が出るし、「開いたら合計が合わない」は一番信用を失う）
        Map<String, List<PurchaseMatrixDTO.ProductTotal>> byCategory = new LinkedHashMap<>();
        for (PurchaseMatrixDTO.ProductTotal pt : productTotals) {
            byCategory.computeIfAbsent(pt.getCategory(), k -> new ArrayList<>()).add(pt);
        }
        List<PurchaseMatrixDTO.CategoryTotal> categoryTotals = new ArrayList<>();
        for (Map.Entry<String, List<PurchaseMatrixDTO.ProductTotal>> e : byCategory.entrySet()) {
            BigDecimal cw = BigDecimal.ZERO, ca = BigDecimal.ZERO;
            BigDecimal ckgW = BigDecimal.ZERO, ckgA = BigDecimal.ZERO;
            int cc = 0;
            boolean conflict = false;
            List<String> members = new ArrayList<>();
            for (PurchaseMatrixDTO.ProductTotal pt : e.getValue()) {
                cw = cw.add(pt.getTotalWeight());
                ca = ca.add(pt.getTotalAmount());
                if (pt.isUnitPriceEligible()) {
                    ckgW = ckgW.add(pt.getTotalWeight());
                    ckgA = ckgA.add(pt.getTotalAmount());
                }
                conflict = conflict || pt.isCategoryConflict();
                members.add(pt.getProductName());
            }
            for (PurchaseMatrixDTO.Row r : rows) {
                for (String member : members) {
                    PurchaseMatrixDTO.Cell cell = r.getCells().get(member);
                    if (cell != null) cc += cell.getCount();
                }
            }
            categoryTotals.add(PurchaseMatrixDTO.CategoryTotal.builder()
                    .category(e.getKey())
                    .products(members)
                    .totalWeight(cw)
                    .totalAmount(ca)
                    .totalCount(cc)
                    .avgUnitPrice(divideOrNull(ckgA, ckgW))
                    .hasCategoryConflict(conflict)
                    .build());
        }
        categoryTotals.sort((a, b) -> b.getTotalAmount().compareTo(a.getTotalAmount()));

        BigDecimal grandAvgUnitPrice = divideOrNull(grandKgAmount, grandKgWeight);
        PurchaseMatrixDTO.GrandTotal grand = PurchaseMatrixDTO.GrandTotal.builder()
                .totalWeight(grandWeight)
                .totalAmount(grandAmount)
                .totalCount(grandCount)
                .prevPeriodDeltaPct(prevPeriodDeltaPct(grandAmount, prevGrandAmount))
                .avgUnitPrice(grandAvgUnitPrice)
                .prevPeriodUnitPriceDeltaPct(prevPeriodDeltaPct(
                        grandAvgUnitPrice, divideOrNull(prevGrandKgAmount, prevGrandKgWeight)))
                .build();

        PurchaseMatrixDTO.MatrixResponse response = PurchaseMatrixDTO.MatrixResponse.builder()
                .products(products)
                .rows(rows)
                .productTotals(productTotals)
                .grand(grand)
                .categoryTotals(categoryTotals)
                .build();
        attachMatrixQuantities(response, mapper.findMatrixQuantityRows(dateFrom, dateTo, granularity),
                mapper.findMatrixQuantityRows(prevFrom, prevTo, granularity));
        return response;
    }

    @Transactional(readOnly = true)
    public List<PurchaseMatrixDTO.PaymentBreakdownRow> paymentBreakdown(LocalDate dateFrom, LocalDate dateTo) {
        Map<String, UnitAnalysis> analysisByMethod = new LinkedHashMap<>();
        for (Map<String, Object> row : mapper.findPaymentQuantityRows(dateFrom, dateTo)) {
            analysisByMethod.computeIfAbsent((String) row.get("payment_method"), key -> new UnitAnalysis()).add(row);
        }
        List<PurchaseMatrixDTO.PaymentBreakdownRow> out = new ArrayList<>();
        for (Map<String, Object> row : mapper.findPaymentBreakdown(dateFrom, dateTo)) {
            UnitAnalysis analysis = analysisByMethod.getOrDefault((String) row.get("payment_method"), new UnitAnalysis());
            out.add(PurchaseMatrixDTO.PaymentBreakdownRow.builder()
                    .paymentMethod(String.valueOf(row.get("payment_method")))
                    .totalWeight(toBigDecimal(row.get("total_weight")))
                    .totalAmount(toBigDecimal(row.get("total_amount")))
                    .quantityBreakdown(analysis.quantities())
                    .unitAverages(analysis.averages())
                    .excludedAmounts(analysis.excluded())
                    .build());
        }
        return out;
    }

    /**
     * その期間で記帳されていない日・伝票(設計 §B-3)。データ源は仕入記録の升目本体
     * ({@code cash_ledger_entries})とは別 —— こちらは「まだそこに行が無い」ことを
     * 答えるので、印刷済みだが出納帳未記入の {@code slips} を直接見る
     * ({@link PurchaseMatrixMapper#findPendingPurchasesInRange}参照)。
     *
     * <p>missingDays は「その日に仕入が無かった」日を含まない —— 未記入伝票が実在する
     * 日だけを数えるので、取引の無い日を異常として誤検知しない。</p>
     */
    @Transactional(readOnly = true)
    public PurchaseMatrixDTO.Coverage coverage(LocalDate dateFrom, LocalDate dateTo) {
        int totalDays = (int) (java.time.temporal.ChronoUnit.DAYS.between(dateFrom, dateTo) + 1);
        LocalDate floor = LocalDate.parse(pendingFloorDate);
        List<Map<String, Object>> raw = mapper.findPendingPurchasesInRange(floor, dateFrom, dateTo);

        List<PurchaseMatrixDTO.PendingSlipRow> pendingSlips = new ArrayList<>();
        Set<LocalDate> missingDaySet = new HashSet<>();
        BigDecimal pendingAmount = BigDecimal.ZERO;
        for (Map<String, Object> row : raw) {
            LocalDateTime printedAt = toLocalDateTime(row.get("printed_at"));
            BigDecimal amount = toBigDecimal(row.get("total_amount"));
            pendingSlips.add(PurchaseMatrixDTO.PendingSlipRow.builder()
                    .slipId(((Number) row.get("id")).longValue())
                    .slipNo(((Number) row.get("slip_no")).intValue())
                    .customerName((String) row.get("customer_name"))
                    .plateNo((String) row.get("plate_no"))
                    .totalAmount(amount)
                    .paymentMethod((String) row.get("payment_method"))
                    .printedAt(printedAt)
                    .version(row.get("version") instanceof Number n ? n.intValue() : null)
                    .build());
            pendingAmount = pendingAmount.add(amount);
            if (printedAt != null) {
                missingDaySet.add(printedAt.toLocalDate());
            }
        }

        return PurchaseMatrixDTO.Coverage.builder()
                .totalDays(totalDays)
                .coveredDays(totalDays - missingDaySet.size())
                .missingDays(missingDaySet.size())
                .pendingCount(pendingSlips.size())
                .pendingAmount(pendingAmount)
                .pendingSlips(pendingSlips)
                .build();
    }

    /** V12 スナップショットが埋まっていない旧行の受け皿。「別の分類」ではなく<b>「不明」</b> */
    static final String UNCLASSIFIED = "未分類";

    /**
     * 品目 → カテゴリを1つに決める（第2便 ⑨）。
     *
     * <p>同じ品目名が複数カテゴリで返るのは稀ではない —— マスタの分類変更（V30/V31 の実例）
     * だけでなく、V12/V15 の埋め戻しで相方が見つからなかった行が恒久的に NULL＝'未分類' で
     * 残るため、VBA 経由で品名がマスタと一致しない伝票が混ざると「一部が未分類・一部が銅類」の
     * 品目が普通に出る。</p>
     *
     * <p>規則（順に適用）:</p>
     * <ol>
     *   <li>候補 = '未分類' 以外のカテゴリ</li>
     *   <li>候補が空 → '未分類'（本当に不明）</li>
     *   <li>候補が1つ → それ</li>
     *   <li>候補が2つ以上 → 金額最大。同額はカテゴリ名の昇順（決定的にする）</li>
     * </ol>
     *
     * <p>🔴 <b>②が肝。</b> '未分類' を候補に混ぜて単純多数決にすると、金額の9割が未分類の
     * 旧行である品目がまとめて未分類へ落ち、<b>分類機能そのものが無意味になる</b>。
     * 実分類が1つでもあればそちらへ寄せる。</p>
     *
     * @return 品目名 → 決定したカテゴリ / 実分類が2つ以上あった品目名の集合
     */
    static Map<String, String> resolveCategories(List<Map<String, Object>> raw, Set<String> conflictsOut) {
        // 品目 → (カテゴリ → 金額)
        Map<String, Map<String, BigDecimal>> byProduct = new LinkedHashMap<>();
        for (Map<String, Object> row : raw) {
            String product = String.valueOf(row.get("product_name"));
            String category = String.valueOf(row.get("category"));
            BigDecimal amount = row.get("total_amount") instanceof BigDecimal bd ? bd
                    : row.get("total_amount") instanceof Number n ? BigDecimal.valueOf(n.doubleValue())
                    : BigDecimal.ZERO;
            byProduct.computeIfAbsent(product, k -> new LinkedHashMap<>()).merge(category, amount, BigDecimal::add);
        }

        Map<String, String> resolved = new LinkedHashMap<>();
        for (Map.Entry<String, Map<String, BigDecimal>> e : byProduct.entrySet()) {
            Map<String, BigDecimal> candidates = new LinkedHashMap<>(e.getValue());
            candidates.remove(UNCLASSIFIED);
            if (candidates.isEmpty()) {
                resolved.put(e.getKey(), UNCLASSIFIED);
                continue;
            }
            if (candidates.size() > 1) {
                conflictsOut.add(e.getKey());
            }
            String winner = candidates.entrySet().stream()
                    // 金額降順 → 同額はカテゴリ名昇順（比較関数を決定的にする）
                    .sorted(Map.Entry.<String, BigDecimal>comparingByValue().reversed()
                            .thenComparing(Map.Entry.comparingByKey()))
                    .findFirst().map(Map.Entry::getKey).orElse(UNCLASSIFIED);
            resolved.put(e.getKey(), winner);
        }
        return resolved;
    }

    /**
     * 仕入先別の集計（第2便 ⑧）。誰にいくら払ったか。
     *
     * <p>単価は kg 明細だけで出す（{@link PurchaseMatrixMapper#findSupplierSummary} の決めごと⑤）。
     * 非kg明細が混ざっていた場合は {@code unitPricePartial} を立てて画面に断らせる ——
     * 黙って一部を除いた平均を出すと、タイヤも込みの単価だと読まれる。</p>
     */
    @Transactional(readOnly = true)
    public List<PurchaseMatrixDTO.SupplierSummaryRow> supplierSummary(LocalDate dateFrom, LocalDate dateTo) {
        Map<SupplierKey, UnitAnalysis> analysisBySupplier = new LinkedHashMap<>();
        for (Map<String, Object> row : mapper.findSupplierQuantityRows(dateFrom, dateTo)) {
            analysisBySupplier.computeIfAbsent(supplierKey(row), key -> new UnitAnalysis()).add(row);
        }
        List<PurchaseMatrixDTO.SupplierSummaryRow> out = new ArrayList<>();
        for (Map<String, Object> row : mapper.findSupplierSummary(dateFrom, dateTo)) {
            UnitAnalysis analysis = analysisBySupplier.getOrDefault(supplierKey(row), new UnitAnalysis());
            BigDecimal kgWeight = toBigDecimal(row.get("kg_weight"));
            BigDecimal kgAmount = toBigDecimal(row.get("kg_amount"));
            int nonKgLines = toInt(row.get("non_kg_line_count"));
            out.add(PurchaseMatrixDTO.SupplierSummaryRow.builder()
                    .customerId(row.get("customer_id") instanceof Number n ? n.longValue() : null)
                    .customerName((String) row.get("customer_name"))
                    .salesPartner(Boolean.TRUE.equals(row.get("is_sales_partner")))
                    .slipCount(toInt(row.get("slip_count")))
                    .lineCount(toInt(row.get("line_count")))
                    .totalWeight(toBigDecimal(row.get("total_weight")))
                    .totalAmount(toBigDecimal(row.get("total_amount")))
                    .avgUnitPrice(divideOrNull(kgAmount, kgWeight))
                    .unitPricePartial(nonKgLines > 0)
                    .lastEntryDate(toLocalDate(row.get("last_entry_date")))
                    .quantityBreakdown(analysis.quantities())
                    .unitAverages(analysis.averages())
                    .excludedAmounts(analysis.excluded())
                    .build());
        }
        return out;
    }

    /**
     * 二重計上の疑い（設計 §B / 大王の裁定 2026-09-02）。
     *
     * <p>{@code /ledger} は同じ行を黄色で「要人手確認」と出すのに、この画面は<b>黙って総量に
     * 入れていた</b>。V19 の ¥5.55億 誤計上と同じ形なので、こちらにも同じ判定を出す。</p>
     *
     * <p>判定そのものは {@link CashManagementService#getLedgerMisfiled} に任せ、ここは
     * <b>2種類に仕分けて数えるだけ</b>。included(相手が売り先・伝票は仕入)はこの画面の数字に
     * 入っており、excluded(伝票が既に売り)は口径で既に外れている —— 混ぜると
     * 「どちらが自分の見ている数字を汚しているのか」が分からなくなる。</p>
     */
    @Transactional(readOnly = true)
    public PurchaseMatrixDTO.MisfiledWarning misfiledWarning(LocalDate dateFrom, LocalDate dateTo) {
        List<LedgerAnalyticsDTO.MisfiledRow> rows = cashManagementService.getLedgerMisfiled(dateFrom, dateTo);

        int includedCount = 0;
        int excludedCount = 0;
        BigDecimal includedAmount = BigDecimal.ZERO;
        BigDecimal excludedAmount = BigDecimal.ZERO;
        for (LedgerAnalyticsDTO.MisfiledRow r : rows) {
            BigDecimal amount = r.getAmount() == null ? BigDecimal.ZERO : r.getAmount();
            if (CashManagementService.MISFILED_SALE_IN_LEDGER.equals(r.getReason())) {
                excludedCount++;
                excludedAmount = excludedAmount.add(amount);
            } else {
                includedCount++;
                includedAmount = includedAmount.add(amount);
            }
        }

        return PurchaseMatrixDTO.MisfiledWarning.builder()
                .includedCount(includedCount)
                .includedAmount(includedAmount)
                .excludedCount(excludedCount)
                .excludedAmount(excludedAmount)
                .rows(rows)
                .build();
    }

    @Transactional(readOnly = true)
    public List<PurchaseMatrixDTO.CellSlipRow> cellSlips(LocalDate dateFrom, LocalDate dateTo, String productName) {
        List<PurchaseMatrixDTO.CellSlipRow> out = new ArrayList<>();
        for (Map<String, Object> row : mapper.findCellSlips(dateFrom, dateTo, productName)) {
            out.add(PurchaseMatrixDTO.CellSlipRow.builder()
                    .entryId(((Number) row.get("entry_id")).longValue())
                    .slipId(((Number) row.get("slip_id")).longValue())
                    .slipNo(((Number) row.get("slip_no")).intValue())
                    .customerName((String) row.get("customer_name"))
                    .entryDate(toLocalDate(row.get("entry_date")))
                    .paymentMethod((String) row.get("payment_method"))
                    .netWeight(toBigDecimal(row.get("net_weight")))
                    .amount(toBigDecimal(row.get("amount")))
                    .unit((String) row.get("unit"))
                    .recordedUnit((String) row.get("recorded_unit"))
                    .build());
        }
        return out;
    }

    private record CellKey(String bucket, String product) { }
    private record SupplierKey(Long customerId, String customerName) { }

    private SupplierKey supplierKey(Map<String, Object> row) {
        return new SupplierKey(row.get("customer_id") instanceof Number n ? n.longValue() : null,
                (String) row.get("customer_name"));
    }

    /** 旧集計の数値を触らず、全階層で数量と有効な金額を再合算する。平均値自体は足さない。 */
    private void attachMatrixQuantities(PurchaseMatrixDTO.MatrixResponse response,
                                       List<Map<String, Object>> currentRows, List<Map<String, Object>> previousRows) {
        MatrixUnitAnalysis current = new MatrixUnitAnalysis(currentRows);
        MatrixUnitAnalysis previous = new MatrixUnitAnalysis(previousRows);
        for (PurchaseMatrixDTO.Row row : response.getRows()) {
            UnitAnalysis analysis = current.rows.getOrDefault(row.getBucketLabel(), new UnitAnalysis());
            row.setQuantityBreakdown(analysis.quantities());
            row.setUnitAverages(analysis.averages());
            row.setExcludedAmounts(analysis.excluded());
            for (Map.Entry<String, PurchaseMatrixDTO.Cell> entry : row.getCells().entrySet()) {
                UnitAnalysis cellAnalysis = current.cells.getOrDefault(
                        new CellKey(row.getBucketLabel(), entry.getKey()), new UnitAnalysis());
                entry.getValue().setQuantityBreakdown(cellAnalysis.quantities());
                entry.getValue().setUnitAverages(cellAnalysis.averages());
                entry.getValue().setExcludedAmounts(cellAnalysis.excluded());
            }
            Map<String, PurchaseMatrixDTO.Cell> categoryCells = new LinkedHashMap<>();
            for (PurchaseMatrixDTO.CategoryTotal category : response.getCategoryTotals()) {
                UnitAnalysis categoryAnalysis = new UnitAnalysis();
                BigDecimal weight = BigDecimal.ZERO;
                BigDecimal amount = BigDecimal.ZERO;
                int count = 0;
                boolean hasCell = false;
                for (String product : category.getProducts()) {
                    PurchaseMatrixDTO.Cell cell = row.getCells().get(product);
                    if (cell == null) continue;
                    hasCell = true;
                    weight = weight.add(cell.getWeight());
                    amount = amount.add(cell.getAmount());
                    count += cell.getCount();
                    categoryAnalysis.merge(current.cells.getOrDefault(
                            new CellKey(row.getBucketLabel(), product), new UnitAnalysis()));
                }
                if (hasCell) {
                    categoryCells.put(category.getCategory(), PurchaseMatrixDTO.Cell.builder()
                            .weight(weight).amount(amount).count(count)
                            .quantityBreakdown(categoryAnalysis.quantities())
                            .unitAverages(categoryAnalysis.averages())
                            .excludedAmounts(categoryAnalysis.excluded()).build());
                }
            }
            row.setCategoryCells(categoryCells);
        }
        for (PurchaseMatrixDTO.ProductTotal product : response.getProductTotals()) {
            UnitAnalysis analysis = current.products.getOrDefault(product.getProductName(), new UnitAnalysis());
            UnitAnalysis prior = previous.products.getOrDefault(product.getProductName(), new UnitAnalysis());
            product.setQuantityBreakdown(analysis.quantities());
            product.setUnitAverages(analysis.averages());
            product.setExcludedAmounts(analysis.excluded());
            product.setPreviousQuantityBreakdown(prior.quantities());
            product.setPreviousUnitAverages(prior.averages());
            product.setPreviousExcludedAmounts(prior.excluded());
        }
        for (PurchaseMatrixDTO.CategoryTotal category : response.getCategoryTotals()) {
            UnitAnalysis analysis = new UnitAnalysis();
            // 実明細のcategoryで束ね直さず、旧ルールで解決された品目の所属を使う。
            for (String product : category.getProducts()) {
                analysis.merge(current.products.getOrDefault(product, new UnitAnalysis()));
            }
            category.setQuantityBreakdown(analysis.quantities());
            category.setUnitAverages(analysis.averages());
            category.setExcludedAmounts(analysis.excluded());
        }
        PurchaseMatrixDTO.GrandTotal grand = response.getGrand();
        grand.setQuantityBreakdown(current.grand.quantities());
        grand.setUnitAverages(current.grand.averages());
        grand.setExcludedAmounts(current.grand.excluded());
        grand.setPreviousQuantityBreakdown(previous.grand.quantities());
        grand.setPreviousUnitAverages(previous.grand.averages());
        grand.setPreviousExcludedAmounts(previous.grand.excluded());
    }

    private static final class MatrixUnitAnalysis {
        final Map<CellKey, UnitAnalysis> cells = new LinkedHashMap<>();
        final Map<String, UnitAnalysis> rows = new LinkedHashMap<>();
        final Map<String, UnitAnalysis> products = new LinkedHashMap<>();
        final UnitAnalysis grand = new UnitAnalysis();

        MatrixUnitAnalysis(List<Map<String, Object>> source) {
            for (Map<String, Object> row : source) {
                String bucket = (String) row.get("bucket");
                String product = (String) row.get("product_name");
                cells.computeIfAbsent(new CellKey(bucket, product), key -> new UnitAnalysis()).add(row);
                rows.computeIfAbsent(bucket, key -> new UnitAnalysis()).add(row);
                products.computeIfAbsent(product, key -> new UnitAnalysis()).add(row);
                grand.add(row);
            }
        }
    }

    /** 記録明細の分析。ヘッダの欠明細を品目・支払方法の明細合計へ割り振らない。 */
    private static final class UnitAnalysis {
        private final Map<String, BigDecimal> quantityByUnit = new java.util.TreeMap<>();
        private final Map<String, BigDecimal> amountByUnit = new java.util.TreeMap<>();
        private long unknownRows;
        private BigDecimal zeroQuantityAmount = BigDecimal.ZERO;
        private BigDecimal unknownUnitAmount = BigDecimal.ZERO;

        void add(Map<String, Object> row) {
            String unit = (String) row.get("unit");
            if (unit != null) {
                quantityByUnit.merge(unit, decimal(row.get("quantity")), BigDecimal::add);
                amountByUnit.merge(unit, decimal(row.get("amount_with_quantity")), BigDecimal::add);
            }
            if (row.get("unknown_unit_rows") instanceof Number n) unknownRows += n.longValue();
            zeroQuantityAmount = zeroQuantityAmount.add(decimal(row.get("zero_quantity_amount")));
            unknownUnitAmount = unknownUnitAmount.add(decimal(row.get("unknown_unit_amount")));
        }

        void merge(UnitAnalysis other) {
            other.quantityByUnit.forEach((unit, quantity) -> quantityByUnit.merge(unit, quantity, BigDecimal::add));
            other.amountByUnit.forEach((unit, amount) -> amountByUnit.merge(unit, amount, BigDecimal::add));
            unknownRows += other.unknownRows;
            zeroQuantityAmount = zeroQuantityAmount.add(other.zeroQuantityAmount);
            unknownUnitAmount = unknownUnitAmount.add(other.unknownUnitAmount);
        }

        QuantityBreakdownDTO quantities() {
            return new QuantityBreakdownDTO(quantityByUnit.entrySet().stream()
                    .map(entry -> new QuantityBreakdownDTO.Quantity(entry.getKey(), entry.getValue())).toList(), unknownRows, 0);
        }

        List<ReportStatsDTO.UnitAverage> averages() {
            return quantityByUnit.entrySet().stream().map(entry -> {
                BigDecimal amount = amountByUnit.get(entry.getKey());
                return new ReportStatsDTO.UnitAverage(entry.getKey(), entry.getValue(), amount,
                        divideOrNull(amount, entry.getValue()));
            }).toList();
        }

        ReportStatsDTO.ExcludedAmounts excluded() {
            return new ReportStatsDTO.ExcludedAmounts(zeroQuantityAmount, unknownUnitAmount);
        }

        private static BigDecimal decimal(Object value) {
            return value == null ? BigDecimal.ZERO : value instanceof BigDecimal amount
                    ? amount : new BigDecimal(value.toString());
        }
    }

    private void validateGranularity(String granularity) {
        if (!GRANULARITIES.contains(granularity)) {
            throw new IllegalArgumentException("granularity は day/week/month/year のいずれかである必要があります: " + granularity);
        }
    }

    /** 与えられた日付を含む、粒度単位のバケット境界 [start, end]（両端含む） */
    LocalDate[] bucketBounds(LocalDate date, String granularity) {
        validateGranularity(granularity);
        return switch (granularity) {
            case "day" -> new LocalDate[]{date, date};
            case "week" -> {
                LocalDate start = date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
                yield new LocalDate[]{start, start.plusDays(6)};
            }
            case "month" -> new LocalDate[]{
                    date.with(TemporalAdjusters.firstDayOfMonth()),
                    date.with(TemporalAdjusters.lastDayOfMonth())};
            default -> new LocalDate[]{
                    date.with(TemporalAdjusters.firstDayOfYear()),
                    date.with(TemporalAdjusters.lastDayOfYear())};
        };
    }

    /** SQL の bucket 文字列は集計後の代表値なので、行の実データから代表日を逆算して境界を引く */
    private LocalDate[] bucketBoundsForRepresentativeDate(Map<String, Object> row, String granularity) {
        // bucket 文字列自体が日/週/月/年いずれの粒度でも「その期間内の1日」を特定できる形
        // （day: "2026-08-23" / week: 月曜日の日付 / month: "2026-08" は1日目 / year: "2026" は1/1）
        String bucket = String.valueOf(row.get("bucket"));
        LocalDate representative = switch (granularity) {
            case "day", "week" -> LocalDate.parse(bucket);
            case "month" -> LocalDate.parse(bucket + "-01");
            default -> LocalDate.parse(bucket + "-01-01");
        };
        return bucketBounds(representative, granularity);
    }

    /**
     * 加重平均単価。<b>分母が 0 か null なら null</b>（「単価が 0 円」ではなく「出せない」）。
     * 式は {@code SUM(amount)/SUM(net_weight)} —— 品目ごとの単価の単純平均ではない
     * （少量の高値が全体を吊り上げる）。
     */
    static BigDecimal divideOrNull(BigDecimal amount, BigDecimal weight) {
        if (amount == null || weight == null || weight.compareTo(BigDecimal.ZERO) <= 0) return null;
        return amount.divide(weight, 2, RoundingMode.HALF_UP);
    }

    /**
     * null = 比較できない（0除算を避ける。「0%」と「データ無し」は区別する）。
     *
     * <p>{@code current} の null も許す —— 単価は「出せない」ことがある（重量0 / 単位が kg でない）。
     * 金額の経路では null は来ないが、単価の経路のために両方を見る。</p>
     */
    static BigDecimal prevPeriodDeltaPct(BigDecimal current, BigDecimal previous) {
        if (current == null) return null;
        if (previous == null || previous.compareTo(BigDecimal.ZERO) == 0) return null;
        return current.subtract(previous)
                .divide(previous, 4, RoundingMode.HALF_UP)
                .multiply(BigDecimal.valueOf(100))
                .setScale(2, RoundingMode.HALF_UP);
    }

    /**
     * 同じ (bucket, product) の Cell が unit 違いで複数回来たときに加算合成する。
     * 存在しなければ新規作成、存在すれば weight/amount/count を足し込む（上書きしない）。
     */
    private static PurchaseMatrixDTO.Cell mergeCell(PurchaseMatrixDTO.Cell existing, BigDecimal weight, BigDecimal amount, int count) {
        if (existing == null) {
            return PurchaseMatrixDTO.Cell.builder().weight(weight).amount(amount).count(count).build();
        }
        return PurchaseMatrixDTO.Cell.builder()
                .weight(existing.getWeight().add(weight))
                .amount(existing.getAmount().add(amount))
                .count(existing.getCount() + count)
                .build();
    }

    /** 件数系。null は 0（「まだ数えていない」ではなく「0件」でよい列にだけ使う） */
    private int toInt(Object obj) {
        return obj instanceof Number n ? n.intValue() : 0;
    }

    private BigDecimal toBigDecimal(Object obj) {
        if (obj instanceof BigDecimal bd) return bd;
        if (obj instanceof Number n) return BigDecimal.valueOf(n.doubleValue());
        return BigDecimal.ZERO;
    }

    private LocalDate toLocalDate(Object obj) {
        if (obj instanceof LocalDate d) return d;
        if (obj instanceof java.sql.Date d) return d.toLocalDate();
        return LocalDate.parse(String.valueOf(obj));
    }

    private LocalDateTime toLocalDateTime(Object obj) {
        if (obj instanceof LocalDateTime dt) return dt;
        if (obj instanceof java.sql.Timestamp ts) return ts.toLocalDateTime();
        return null;
    }
}
