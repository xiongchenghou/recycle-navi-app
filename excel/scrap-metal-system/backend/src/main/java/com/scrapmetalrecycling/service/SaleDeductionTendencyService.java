package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.util.SaleTendencyKeys;
import com.scrapmetalrecycling.util.SlipTestScope;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.function.BiPredicate;

/**
 * 売鉄記録 G「買主の引き方」（裁定 282〔仮番〕）: この買主・この品名で、以前はふつう何 % 引かれていたか。<b>読むだけ</b>。
 * 画面は重量引の下に 1 行の参考を出すだけで、何も入れない・何も止めない（裁定 124 の「買主ごとの率を置かない」は不変）。
 *
 * <p>母数は 2 つ:</p>
 * <ul>
 *   <li>Excel の売鉄台帳（最後の取り込み・数えた行 {@code COUNTED}）のうち、帳簿の始まり（{@link SalesInspectionService#ledgerStart}）より前の日。
 *       重量引は台帳の「ダスト」列（{@code dust_weight}）。</li>
 *   <li>帳簿の始まりからの売り伝票のうち、仕切書と合わせて「確認済」にしたもの（{@code sale_record_checks}）。
 *       重量引は伝票の値（ダスト引＋重量引）から、「うち」で別品名へ抜いた公斤を引いたもの（抜いた分は引かれた分ではない）。</li>
 * </ul>
 * どちらも {@code before} の日<b>より前</b>だけを数える（開いている組そのものを「いつも」に混ぜない）。
 * 買主・品名の寄せ方は {@link SaleTendencyKeys} の 1 か所。
 */
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SaleDeductionTendencyService {

    /** 一度に聞ける品名の数（1 つの組の品名は多くても十数） */
    public static final int MAX_PRODUCTS = 50;

    /** 買主の札（{@link #buyerTops}）で一度に聞ける買主の数（売り先は多くても数十） */
    public static final int MAX_BUYERS = 200;

    /** 買主の札に出す品名の数（草稿 G: 札の下 2 行） */
    public static final int TOP_PRODUCTS = 2;

    private final JdbcTemplate jdbc;
    private final CustomerMapper customerMapper;
    private final SalesInspectionService inspectionService;

    static final String EXCEL_SQL =
            "SELECT company_name, product_name, gross_weight, empty_weight, dust_weight "
            + "  FROM excel_sale_ledger_rows "
            + " WHERE import_id = (SELECT MAX(id) FROM excel_sale_ledger_imports) AND status = 'COUNTED' "
            + "   AND transaction_date < ? AND transaction_date < ?";

    static final String SYSTEM_SQL =
            "SELECT s.id AS slip_id, s.customer_id, COALESCE(c.name, s.customer_name) AS buyer, "
            + "       si.line_no, si.split_of_line_no, si.product_name, si.gross_weight, si.empty_weight, "
            + "       si.dust_deduction, si.weight_deduction "
            + "  FROM slips s "
            + "  JOIN sale_record_checks k ON k.slip_id = s.id "
            + "  JOIN slip_items si ON si.slip_id = s.id "
            + "  LEFT JOIN customers c ON c.id = s.customer_id "
            + " WHERE COALESCE(s.slip_type,'PURCHASE') = 'SALE' AND COALESCE(s.status,'SAVED') <> 'VOID' "
            + "   AND " + SlipTestScope.NOT_TEST_S
            + "   AND s.transaction_date >= ? AND s.transaction_date < ?";

    /** 1 品名の結果。name は聞かれた字のまま（画面がその行に当てる） */
    public record ProductTendency(String name, int count, Double median, Double max, int excluded) {}

    /**
     * @param buyerKnown この買主の行が 1 つでもあるか（品名を問わず・除いた行も含む）。false なら画面は「この買主の記録はまだありません」
     */
    public record Result(boolean buyerKnown, List<ProductTendency> products, int excelRows, int systemRows) {}

    /**
     * 買主の札 1 枚分。products は回数の多い順に最大 {@value #TOP_PRODUCTS} 品（数えた回が 1 回以上のものだけ）・name はその品名で一番多い書き方。
     * buyerKnown が false なら札は「引き方の記録はまだありません」。
     */
    public record BuyerTendency(Long customerId, boolean buyerKnown, List<ProductTendency> products) {}

    public Result tendency(Long customerId, String buyerName, LocalDate before, List<String> productNames) {
        if (before == null) throw new IllegalArgumentException("before は必須です");
        List<String> names = productNames == null ? List.of() : productNames;
        if (names.size() > MAX_PRODUCTS) throw new IllegalArgumentException("品名は " + MAX_PRODUCTS + " までです");
        String name = buyerName;
        if (customerId != null) {
            Customer c = customerMapper.selectById(customerId);
            if (c != null && c.getName() != null && !c.getName().isBlank()) name = c.getName();
        }
        String buyerKey = SaleTendencyKeys.buyer(name);
        if (buyerKey.isEmpty() && customerId == null) throw new IllegalArgumentException("買主が分かりません");

        LocalDate start = inspectionService.ledgerStart();
        Map<String, List<SaleDeductionTendency.Sample>> byProduct = new HashMap<>();
        int[] excel = {0};
        jdbc.query(EXCEL_SQL, rs -> {
            // 鍵が空（法人格だけの名前など）は名前で寄せない —— 空どうしで他社の行を拾う。Excel には id が無いので 0 行
            if (buyerKey.isEmpty() || !buyerKey.equals(SaleTendencyKeys.buyer(rs.getString("company_name")))) return;
            excel[0]++;
            double base = Math.max(num(rs, "gross_weight") - num(rs, "empty_weight"), 0);
            byProduct.computeIfAbsent(SaleTendencyKeys.product(rs.getString("product_name")), k -> new ArrayList<>())
                    .add(new SaleDeductionTendency.Sample(base, num(rs, "dust_weight")));
        }, Date.valueOf(before), Date.valueOf(start));

        int systemRows = 0;
        BiPredicate<Long, String> wanted = (cid, key) ->
                (customerId != null && customerId.equals(cid)) || (!buyerKey.isEmpty() && buyerKey.equals(key));
        for (SystemSlip slip : systemSlips(start, before, wanted).values()) {
            for (SystemItem it : slip.items()) {
                systemRows++;
                byProduct.computeIfAbsent(SaleTendencyKeys.product(it.productName()), k -> new ArrayList<>())
                        .add(systemSample(slip.items(), it));
            }
        }

        List<ProductTendency> out = new ArrayList<>();
        for (String p : names) {
            SaleDeductionTendency.Stats st = SaleDeductionTendency.of(byProduct.getOrDefault(SaleTendencyKeys.product(p), List.of()));
            out.add(new ProductTendency(p, st.count(), st.median(), st.max(), st.excluded()));
        }
        return new Result(excel[0] + systemRows > 0, out, excel[0], systemRows);
    }

    /**
     * 買主の札（草稿 G・裁定 282〔仮番〕）: 買主ごとに、回数の多い品名 {@value #TOP_PRODUCTS} つの「いつも」。読むだけ。
     * 数え方・母数・買主の寄せ方は {@link #tendency} と同じ（id が同じか、名前の鍵が同じ）。Excel とシステムを 1 回ずつ読み、買主ごとに分ける。
     *
     * @param customerIds 聞く買主（返す順もこの順・重複と null は落とす）
     * @param before      この日より前だけを数える
     */
    public List<BuyerTendency> buyerTops(List<Long> customerIds, LocalDate before) {
        if (before == null) throw new IllegalArgumentException("before は必須です");
        List<Long> ids = customerIds == null ? List.of()
                : customerIds.stream().filter(Objects::nonNull).distinct().toList();
        if (ids.size() > MAX_BUYERS) throw new IllegalArgumentException("買主は " + MAX_BUYERS + " までです");
        if (ids.isEmpty()) return List.of();

        Map<String, List<Long>> idsByKey = new HashMap<>();
        for (Customer c : customerMapper.selectBatchIds(ids)) {
            String key = SaleTendencyKeys.buyer(c.getName());
            if (!key.isEmpty()) idsByKey.computeIfAbsent(key, k -> new ArrayList<>()).add(c.getId());
        }
        Map<Long, Bucket> buckets = new LinkedHashMap<>();
        for (Long id : ids) buckets.put(id, new Bucket());

        LocalDate start = inspectionService.ledgerStart();
        jdbc.query(EXCEL_SQL, rs -> {
            List<Long> who = idsByKey.get(SaleTendencyKeys.buyer(rs.getString("company_name")));
            if (who == null) return;
            double base = Math.max(num(rs, "gross_weight") - num(rs, "empty_weight"), 0);
            SaleDeductionTendency.Sample sample = new SaleDeductionTendency.Sample(base, num(rs, "dust_weight"));
            String product = rs.getString("product_name");
            for (Long id : who) buckets.get(id).add(product, sample);
        }, Date.valueOf(before), Date.valueOf(start));

        BiPredicate<Long, String> wanted = (cid, key) -> buckets.containsKey(cid) || idsByKey.containsKey(key);
        for (SystemSlip slip : systemSlips(start, before, wanted).values()) {
            Set<Long> who = new LinkedHashSet<>();
            if (buckets.containsKey(slip.customerId())) who.add(slip.customerId());
            who.addAll(idsByKey.getOrDefault(slip.buyerKey(), List.of()));
            for (SystemItem it : slip.items()) {
                SaleDeductionTendency.Sample sample = systemSample(slip.items(), it);
                for (Long id : who) buckets.get(id).add(it.productName(), sample);
            }
        }

        List<BuyerTendency> out = new ArrayList<>();
        buckets.forEach((id, b) -> out.add(new BuyerTendency(id, b.rows > 0, b.top(TOP_PRODUCTS))));
        return out;
    }

    /** 1 人の買主の標本を品名の鍵ごとに。書き方の数も数え、札には一番多い書き方を出す */
    private static final class Bucket {
        int rows;
        final Map<String, List<SaleDeductionTendency.Sample>> samples = new HashMap<>();
        final Map<String, Map<String, Integer>> spellings = new HashMap<>();

        void add(String product, SaleDeductionTendency.Sample s) {
            rows++;
            String key = SaleTendencyKeys.product(product);
            samples.computeIfAbsent(key, k -> new ArrayList<>()).add(s);
            String raw = product == null ? "" : product.strip();
            spellings.computeIfAbsent(key, k -> new HashMap<>()).merge(raw, 1, Integer::sum);
        }

        List<ProductTendency> top(int n) {
            List<ProductTendency> all = new ArrayList<>();
            samples.forEach((key, list) -> {
                SaleDeductionTendency.Stats st = SaleDeductionTendency.of(list);
                if (st.count() == 0 || key.isEmpty()) return;
                String name = spellings.get(key).entrySet().stream()
                        .sorted(Map.Entry.<String, Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey()))
                        .findFirst().map(Map.Entry::getKey).orElse(key);
                all.add(new ProductTendency(name, st.count(), st.median(), st.max(), st.excluded()));
            });
            all.sort(Comparator.comparingInt(ProductTendency::count).reversed().thenComparing(ProductTendency::name));
            return all.size() > n ? List.copyOf(all.subList(0, n)) : List.copyOf(all);
        }
    }

    /** システムの明細 1 行（読んだまま） */
    record SystemItem(Integer lineNo, Integer splitOfLineNo, String productName,
                      double gross, double empty, double dust, double weightDeduction) {}

    /** 確認済の売り伝票 1 枚（顧客 id・名前の鍵・明細） */
    record SystemSlip(Long customerId, String buyerKey, List<SystemItem> items) {}

    /** 確認済の売り伝票のうち、wanted（顧客 id, 名前の鍵）が通すものを伝票ごとに（伝票 id → 伝票） */
    private Map<Long, SystemSlip> systemSlips(LocalDate start, LocalDate before, BiPredicate<Long, String> wanted) {
        Map<Long, SystemSlip> bySlip = new LinkedHashMap<>();
        if (!start.isBefore(before)) return bySlip;
        jdbc.query(SYSTEM_SQL, rs -> {
            long raw = rs.getLong("customer_id");
            Long cid = rs.wasNull() ? null : raw;
            String key = SaleTendencyKeys.buyer(rs.getString("buyer"));
            if (!wanted.test(cid, key)) return;
            bySlip.computeIfAbsent(rs.getLong("slip_id"), k -> new SystemSlip(cid, key, new ArrayList<>())).items().add(new SystemItem(
                    intOrNull(rs, "line_no"), intOrNull(rs, "split_of_line_no"), rs.getString("product_name"),
                    num(rs, "gross_weight"), num(rs, "empty_weight"), num(rs, "dust_deduction"), num(rs, "weight_deduction")));
        }, start.atStartOfDay(), before.atStartOfDay());
        return bySlip;
    }

    /**
     * 伝票の 1 明細 → 1 回分。元の行の重量引には「うち」で抜いた公斤が足してある（Excel の書き方・{@code SlipService#correctSaleRecord}）ので、
     * 抜いた分（うちの行の 総重量 − 空車）を引いて、元の行の基礎からも外す —— 前端 {@code fromSlipItems}・{@code lineWeight} と同じ読み方。
     */
    static SaleDeductionTendency.Sample systemSample(List<SystemItem> slip, SystemItem it) {
        double moved = 0;
        if (it.splitOfLineNo() == null && it.lineNo() != null) {
            for (SystemItem c : slip) {
                if (it.lineNo().equals(c.splitOfLineNo())) {
                    double b = c.gross() - c.empty();
                    if (b > 0) moved += b;
                }
            }
        }
        double base = it.gross() - it.empty() - moved;
        double deduction = it.dust() + it.weightDeduction() - moved;
        return new SaleDeductionTendency.Sample(base, deduction);
    }

    private static double num(ResultSet rs, String col) throws SQLException {
        BigDecimal v = rs.getBigDecimal(col);
        return v == null ? 0 : v.doubleValue();
    }

    private static Integer intOrNull(ResultSet rs, String col) throws SQLException {
        int v = rs.getInt(col);
        return rs.wasNull() ? null : v;
    }
}
