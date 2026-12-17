package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.UnitSql;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;

/**
 * 本人確認書を探して選んだ人の<b>合計</b>（何回・何 kg・いくら・いつからいつまで。大王 2026-12-17 問答卡「照这版做」）。
 *
 * <p>画面・印刷・Excel の数字は<b>全部ここの 1 回の計算</b>から出す。画面側では足し直さない
 * （勾を入れた分の小計だけ、{@link Slip#qty} と台帳の金額を足す）。</p>
 *
 * <ul>
 *   <li>数えるのは <b>2026-09-26 以降の取引だけ</b>（{@link HonninKakuninScope}・旧 Excel の記録は頼まれても数えない）。</li>
 *   <li>数えるのは<b>出せる伝票だけ</b>。作廃・テスト・売却・未印刷は、頼まれた id に混ざっていても数えない
 *       （{@link HonninKakuninSearchService#REASON_SQL} ＝一覧で灰色にするのと同じ判定）。</li>
 *   <li>金額は<b>台帳の金額</b>（一覧の行に出ている金額）。品目の金額を足した数と違う伝票があれば、差を {@link Totals#restAmount} で返し、
 *       品目別の表の合計が台帳の合計と必ず合うようにする。黙って落とさない。</li>
 *   <li>数量は {@code slip_items.net_weight}（正味。総重量は正味だけ入れた行で 0 になるので読まない）。
 *       <b>単位をまたいで足さない</b>（タイヤの「本」を kg に混ぜない。{@link UnitSql#EFFECTIVE_UNIT}）。</li>
 * </ul>
 */
@Service
public class HonninTotalsService {

    /** 単位ごとの数量。kg が先 */
    public record UnitQty(String unit, BigDecimal qty) {}

    /** 品目別・月別の 1 行。{@code label} は品名（無ければ null）か {@code 2026-12} */
    public record Group(String label, int slips, List<UnitQty> qty, long amount) {}

    /** 伝票 1 枚 */
    public record Slip(long slipId, int slipNo, LocalDateTime at, LocalDate on, String name, String plate, String items,
                       List<UnitQty> qty, long amount) {}

    /**
     * @param restSlips  品目の金額の合計が台帳の金額と違う（品目の無い伝票を含む）伝票の数
     * @param restAmount その差の合計（台帳 − 品目）
     */
    public record Totals(int count, List<UnitQty> qty, long amount, LocalDate from, LocalDate to,
                         List<Group> products, List<Group> months, int restSlips, long restAmount, List<Slip> slips) {}

    private static final String SLIPS = "SELECT l.slip_id, l.slip_no, l.transacted_at, l.transacted_on, l.counterparty_name,"
            + " l.item_summary, l.total_amount, l.plate_region, l.plate_class, l.plate_kana, l.plate_no"
            + " FROM slip_legal_ledger l LEFT JOIN slips s ON s.id = l.slip_id"
            + " WHERE l.slip_id = ANY(?::bigint[]) AND " + HonninKakuninScope.IN_SCOPE_L + " AND (" + HonninKakuninSearchService.REASON_SQL + ") IS NULL"
            + " ORDER BY l.transacted_at NULLS LAST, l.slip_no, l.id";

    private static final String ITEMS = "SELECT si.slip_id, si.product_name, " + UnitSql.EFFECTIVE_UNIT + " AS unit,"
            + " COALESCE(sum(si.net_weight), 0) AS qty, COALESCE(sum(si.amount), 0) AS amount"
            + " FROM slip_items si WHERE si.slip_id = ANY(?::bigint[]) GROUP BY 1, 2, 3 ORDER BY 1, 2, 3";

    private final JdbcTemplate jdbc;

    public HonninTotalsService(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true)
    public Totals of(List<Long> slipIds) {
        List<Long> ids = slipIds == null ? List.of() : slipIds.stream().filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) throw new IllegalArgumentException("伝票を選んでください");
        if (ids.size() > HonninKakuninSearchService.IDS_LIMIT) {
            throw new IllegalArgumentException("一度に合計できる伝票は " + HonninKakuninSearchService.IDS_LIMIT + " 件までです");
        }
        String array = ids.stream().map(String::valueOf).collect(Collectors.joining(",", "{", "}"));
        Map<Long, List<Map<String, Object>>> itemsOf = jdbc.queryForList(ITEMS, array).stream()
                .collect(Collectors.groupingBy(r -> ((Number) r.get("slip_id")).longValue()));

        Sum all = new Sum();
        Map<String, Sum> products = new LinkedHashMap<>();
        Map<String, Sum> months = new TreeMap<>(Comparator.reverseOrder());
        List<Slip> slips = new ArrayList<>();
        int restSlips = 0;
        long restAmount = 0;
        LocalDate from = null, to = null;
        for (Map<String, Object> r : jdbc.queryForList(SLIPS, array)) {
            long id = ((Number) r.get("slip_id")).longValue();
            long amount = r.get("total_amount") == null ? 0 : ((Number) r.get("total_amount")).longValue();
            LocalDate on = r.get("transacted_on") == null ? null : ((java.sql.Date) r.get("transacted_on")).toLocalDate();
            Sum slip = new Sum();
            long itemAmount = 0;
            for (Map<String, Object> i : itemsOf.getOrDefault(id, List.of())) {
                String unit = (String) i.get("unit");
                BigDecimal qty = (BigDecimal) i.get("qty");
                long yen = ((Number) i.get("amount")).longValue();
                String product = i.get("product_name") == null ? "" : i.get("product_name").toString().trim();
                itemAmount += yen;
                slip.add(unit, qty);
                products.computeIfAbsent(product, k -> new Sum()).add(id, yen).add(unit, qty);
            }
            if (itemAmount != amount || !itemsOf.containsKey(id)) {
                restSlips++;
                restAmount += amount - itemAmount;
            }
            Sum month = months.computeIfAbsent(on == null ? "" : on.toString().substring(0, 7), k -> new Sum()).add(id, amount);
            all.add(id, amount);
            slip.qty.forEach((unit, qty) -> { month.add(unit, qty); all.add(unit, qty); });
            if (on != null && (from == null || on.isBefore(from))) from = on;
            if (on != null && (to == null || on.isAfter(to))) to = on;
            slips.add(new Slip(id, ((Number) r.get("slip_no")).intValue(),
                    r.get("transacted_at") instanceof Timestamp t ? t.toLocalDateTime() : null, on,
                    (String) r.get("counterparty_name"),
                    HonninKakuninSearchService.plateText(r.get("plate_region"), r.get("plate_class"), r.get("plate_kana"), r.get("plate_no")),
                    (String) r.get("item_summary"), slip.units(), amount));
        }
        List<Group> byProduct = products.entrySet().stream().map(e -> e.getValue().group(e.getKey()))
                .sorted(Comparator.comparingLong(Group::amount).reversed()).toList();
        List<Group> byMonth = months.entrySet().stream().map(e -> e.getValue().group(e.getKey())).toList();
        return new Totals(slips.size(), all.units(), all.amount, from, to, byProduct, byMonth, restSlips, restAmount, slips);
    }

    /** 足していく途中の 1 束 */
    private static final class Sum {
        private final Set<Long> slips = new HashSet<>();
        private final Map<String, BigDecimal> qty = new LinkedHashMap<>();
        private long amount;

        Sum add(long slipId, long yen) {
            slips.add(slipId);
            amount += yen;
            return this;
        }

        void add(String unit, BigDecimal q) {
            if (q.signum() != 0) qty.merge(unit, q, BigDecimal::add);
        }

        List<UnitQty> units() {
            return qty.entrySet().stream()
                    .sorted(Comparator.comparing((Map.Entry<String, BigDecimal> e) -> !"kg".equals(e.getKey())).thenComparing(Map.Entry::getKey))
                    .map(e -> new UnitQty(e.getKey(), e.getValue())).toList();
        }

        Group group(String label) {
            return new Group(label.isEmpty() ? null : label, slips.size(), units(), amount);
        }
    }
}
