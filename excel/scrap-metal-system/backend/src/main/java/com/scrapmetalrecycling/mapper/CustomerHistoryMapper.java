package com.scrapmetalrecycling.mapper;

import com.scrapmetalrecycling.util.UnitSql;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

/**
 * {@code archive_YYYYMMDD}（9/1 リセット退避スキーマ）を<b>只読</b>で覗き、
 * 車号候補の並び順を補う（Phase 0、vehicle-plate-customer-matching）。
 *
 * <h2>なぜ要るか</h2>
 * <p>2026-09-01 のリセットは {@code customers.total_transactions / last_transaction_at} を
 * 0 に戻した（オーナー裁定「アーカイブして隠す」。docs/RESET-TABLE-LIST.md）。
 * その結果 {@code CustomerMapper.findByExactPlateNo} の
 * {@code ORDER BY total_transactions DESC NULLS LAST, last_transaction_at DESC NULLS LAST} は
 * 9/1 以降ずっと同点＝物理順（実質ランダム）になった。生産実測（2026-09-04）では
 * 活きている顧客 9,254 人のうち <b>1,826 個の車号に 2 人以上</b>（67% の客がぶら下がる）、
 * 一年分の伝票の <b>57% が同号多客の車号</b>に落ち、うち <b>21%</b> は本来の常連ではない客に
 * 開かれていた。並び順が意味を持たないままでは、この撞号を毎回また問い直すことになる。</p>
 *
 * <h2>約束（このクラスの境界）</h2>
 * <ul>
 *   <li><b>読むだけ。</b> 1 本も書き込まない（{@code CustomerHistorySqlScopeTest} が固定）。</li>
 *   <li><b>{@code customers.total_transactions / last_transaction_at} には一切触らない。</b>
 *       9/1 リセットの裁定を上書きしない —— ここで作る値は並び順の材料としてだけ使う。</li>
 *   <li><b>archive の文字列はこのクラスにしか現れない。</b> 呼び出し側（{@code CustomerService}）は
 *       schema 名を一切知らない。</li>
 *   <li>archive スキーマが無い・env 未設定・ホワイトリスト外はすべて
 *       「archive を諦めて public だけで動く」に倒す（fail-soft）——
 *       この機能が無くても車号検索そのものは今までどおり動くべきだから。</li>
 * </ul>
 */
@Component
@Slf4j
public class CustomerHistoryMapper {

    /**
     * env の値を受け付けるホワイトリスト。{@code reset-for-golive.sh} / {@code golive-via-ssm.sh}
     * が作るスキーマ名は常に「archive_」+ 8 桁日付（例: archive_20260901）— それ以外は
     * SQL へ生で連結しない（スキーマ名はプレースホルダ化できないため、ここが唯一の防波堤）。
     */
    private static final Pattern SCHEMA_PATTERN = Pattern.compile("^archive_\\d{8}$");

    /** 結果をこの時間だけ使い回す。同じ車号を続けて打っても毎回 archive を突かない */
    private static final long CACHE_MILLIS = 10 * 60 * 1000L;

    private final JdbcTemplate jdbc;
    private final String configuredSchema;

    /** null = 未解決（初回アクセスで {@link #archiveSlipsTable()} が決める）、"" = archive 無し */
    private volatile String resolvedSchema;

    private final Map<String, CacheEntry<Map<Long, Prior>>> priorsCache = new ConcurrentHashMap<>();
    private final Map<String, CacheEntry<List<Map<String, Object>>>> usualProductCache = new ConcurrentHashMap<>();

    public CustomerHistoryMapper(JdbcTemplate jdbc,
                                  @Value("${app.archive.schema:archive_20260901}") String configuredSchema) {
        this.jdbc = jdbc;
        this.configuredSchema = configuredSchema;
    }

    /**
     * 収購伝票（全期間・作廃を除く）に付款方式＝月結が 1 枚でもある客の id（{@code public.slips ∪ archive.slips}）。
     * 付款方式の既定値の根拠（Q-20261008-18）。主档の default_payment_method は読まない。売上・振込・日後払いは数えない。
     */
    public java.util.Set<Long> monthlyPurchaseCustomerIds(List<Long> customerIds) {
        List<Long> ids = distinctSorted(customerIds);
        if (ids.isEmpty()) return java.util.Set.of();
        String marks = placeholders(ids.size());
        String where = " WHERE slip_type = 'PURCHASE' AND payment_method = 'MONTHLY' AND COALESCE(status,'') <> 'VOID' AND customer_id IN (" + marks + ")";
        String sql = "SELECT DISTINCT customer_id FROM slips" + where;
        String archiveSlips = archiveSlipsTable();
        Object[] params = ids.toArray();
        if (archiveSlips != null) {
            sql = "SELECT customer_id FROM " + archiveSlips + where + " UNION " + sql;
            params = concat(ids.toArray(), ids.toArray());
        }
        return new java.util.HashSet<>(jdbc.queryForList(sql, Long.class, params));
    }

    /** 候補ごとの来店先験。見つからない客は呼び出し側でゼロ値として扱うこと（このメソッドは行を作らない） */
    public record Prior(int visitCount12m, LocalDateTime lastVisitAt, Integer usualWeekday) {
        public static final Prior EMPTY = new Prior(0, null, null);
    }

    private record CacheEntry<T>(T value, long expiresAtMillis) {
        boolean isExpired() {
            return System.currentTimeMillis() >= expiresAtMillis;
        }
    }

    /**
     * 直近 12 か月の来店回数・最終来店・よく来る曜日（{@code public.slips ∪ archive.slips}）。
     *
     * <p>「よく来る曜日」は先験として弱い（本番実測: 5 回以上来た客のうち 3 時間窓に集中するのは
     * 17%）ので並び順には使わない。表示用に持たせるだけ。</p>
     */
    public Map<Long, Prior> priors(List<Long> customerIds) {
        List<Long> ids = distinctSorted(customerIds);
        if (ids.isEmpty()) return Map.of();
        String cacheKey = ids.toString();
        CacheEntry<Map<Long, Prior>> cached = priorsCache.get(cacheKey);
        if (cached != null && !cached.isExpired()) return cached.value();

        Map<Long, List<LocalDateTime>> visitsByCustomer = new HashMap<>();
        String placeholders = placeholders(ids.size());
        String sql = "SELECT customer_id, transaction_date FROM slips "
                + "WHERE COALESCE(status,'') <> 'VOID' AND customer_id IN (" + placeholders + ")";
        String archiveSlips = archiveSlipsTable();
        if (archiveSlips != null) {
            sql = "SELECT customer_id, transaction_date FROM " + archiveSlips + " "
                    + "WHERE COALESCE(status,'') <> 'VOID' AND customer_id IN (" + placeholders + ") "
                    + "UNION ALL " + sql;
        }
        Object[] params = archiveSlips != null
                ? concat(ids.toArray(), ids.toArray())
                : ids.toArray();
        jdbc.query(sql, rs -> {
            Long customerId = rs.getLong("customer_id");
            LocalDateTime transactionDate = rs.getTimestamp("transaction_date").toLocalDateTime();
            visitsByCustomer.computeIfAbsent(customerId, k -> new ArrayList<>()).add(transactionDate);
        }, params);

        LocalDateTime twelveMonthsAgo = LocalDateTime.now().minusMonths(12);
        Map<Long, Prior> result = new HashMap<>();
        for (Map.Entry<Long, List<LocalDateTime>> entry : visitsByCustomer.entrySet()) {
            List<LocalDateTime> visits = entry.getValue();
            LocalDateTime lastVisitAt = visits.stream().max(LocalDateTime::compareTo).orElse(null);
            List<LocalDateTime> recent = visits.stream()
                    .filter(v -> !v.isBefore(twelveMonthsAgo))
                    .collect(Collectors.toList());
            Integer usualWeekday = recent.isEmpty() ? null : modeWeekday(recent);
            result.put(entry.getKey(), new Prior(recent.size(), lastVisitAt, usualWeekday));
        }
        priorsCache.put(cacheKey, new CacheEntry<>(result, System.currentTimeMillis() + CACHE_MILLIS));
        return result;
    }

    /**
     * 「いちばん多く持ってきた品目」の素材（{@code CustomerMapper.findUsualProducts} と<b>まったく同じ形</b>
     * ―― customer_id / product_name / hits / total の 4 キーを持つ行を、顧客ごとに最多の 1 品目だけ返す。
     * 過半数フィルタ（{@code CustomerService.pickUsualProduct}）は呼び出し側の責務のまま —— ここは
     * {@code public.slips ∪ archive.slips} へデータ源を広げるだけで、判定は 1 か所に留める。
     */
    public List<Map<String, Object>> usualProducts(List<Long> customerIds) {
        List<Long> ids = distinctSorted(customerIds);
        if (ids.isEmpty()) return List.of();
        String cacheKey = ids.toString();
        CacheEntry<List<Map<String, Object>>> cached = usualProductCache.get(cacheKey);
        if (cached != null && !cached.isExpired()) return cached.value();

        // customer_id, product_name → 回数。同じ id が public / archive 双方の主キー空間を
        // 持つ（9/1 リセットで採番が振り直された）ので、伝票の同一性は「どちらの表由来か」＋
        // 生の id で見分ける（DISTINCT の対象を 'P:123' / 'A:123' の合成キーにする）。
        Map<Long, Map<String, Integer>> hitsByCustomerAndProduct = new HashMap<>();
        Map<Long, Integer> totalByCustomer = new HashMap<>();
        String placeholders = placeholders(ids.size());
        String publicSql = "SELECT 'P' AS src, s.id AS slip_id, s.customer_id, si.product_name "
                + "FROM slips s JOIN slip_items si ON si.slip_id = s.id "
                + "WHERE COALESCE(s.status,'') <> 'VOID' AND COALESCE(si.product_name,'') <> '' "
                + "AND s.customer_id IN (" + placeholders + ")";
        String archiveSlips = archiveSlipsTable();
        String archiveSlipItems = archiveSlipItemsTable();
        Object[] params;
        String sql;
        if (archiveSlips != null && archiveSlipItems != null) {
            String archiveSql = "SELECT 'A' AS src, s.id AS slip_id, s.customer_id, si.product_name "
                    + "FROM " + archiveSlips + " s JOIN " + archiveSlipItems + " si ON si.slip_id = s.id "
                    + "WHERE COALESCE(s.status,'') <> 'VOID' AND COALESCE(si.product_name,'') <> '' "
                    + "AND s.customer_id IN (" + placeholders + ")";
            sql = archiveSql + " UNION ALL " + publicSql;
            params = concat(ids.toArray(), ids.toArray());
        } else {
            sql = publicSql;
            params = ids.toArray();
        }

        // 「何枚のうち何枚がこの品目か」を数えるため、伝票（src+slip_id）ごとに品目集合を先に畳む
        Map<String, java.util.Set<String>> productsBySlip = new HashMap<>();
        Map<String, Long> customerBySlip = new HashMap<>();
        jdbc.query(sql, rs -> {
            String slipKey = rs.getString("src") + ":" + rs.getLong("slip_id");
            long customerId = rs.getLong("customer_id");
            String productName = rs.getString("product_name");
            customerBySlip.put(slipKey, customerId);
            productsBySlip.computeIfAbsent(slipKey, k -> new java.util.HashSet<>()).add(productName);
        }, params);

        for (Map.Entry<String, java.util.Set<String>> entry : productsBySlip.entrySet()) {
            Long customerId = customerBySlip.get(entry.getKey());
            totalByCustomer.merge(customerId, 1, Integer::sum);
            Map<String, Integer> perProduct = hitsByCustomerAndProduct.computeIfAbsent(customerId, k -> new HashMap<>());
            for (String productName : entry.getValue()) {
                perProduct.merge(productName, 1, Integer::sum);
            }
        }

        List<Map<String, Object>> result = new ArrayList<>();
        for (Map.Entry<Long, Map<String, Integer>> entry : hitsByCustomerAndProduct.entrySet()) {
            Long customerId = entry.getKey();
            int total = totalByCustomer.getOrDefault(customerId, 0);
            String best = null;
            int bestHits = -1;
            for (Map.Entry<String, Integer> p : entry.getValue().entrySet()) {
                if (p.getValue() > bestHits
                        || (p.getValue() == bestHits && (best == null || p.getKey().compareTo(best) < 0))) {
                    best = p.getKey();
                    bestHits = p.getValue();
                }
            }
            // CustomerMapper.findUsualProducts と同じ4キー — customerId は Long のまま渡す
            // （呼び出し側は (Number) row.get("customer_id")).longValue() で読む既存コードのまま通る）
            Map<String, Object> row = new HashMap<>();
            row.put("customer_id", customerId);
            row.put("product_name", best);
            row.put("hits", bestHits);
            row.put("total", total);
            result.add(row);
        }
        usualProductCache.put(cacheKey, new CacheEntry<>(result, System.currentTimeMillis() + CACHE_MILLIS));
        return result;
    }

    // ================================================================
    // 伝票録入画面の顧客履歴パネル（2026-09-16）。ここも読むだけ。
    // ================================================================

    /** 履歴 1 枚分。{@code src} は 'A'（退避）/'P'（現行）、{@code schema} は src='A' のときだけ値を持つ */
    public record HistorySlipRow(
            String src, String schema, Long id, Integer slipNo, LocalDateTime transactionDate,
            String slipType, String status, String paymentMethod,
            BigDecimal totalAmount, BigDecimal taxAmount, BigDecimal totalNetWeight,
            String operatorName, String remarks, String customerName, String plateNo) { }

    /** 履歴 1 行分の明細 */
    public record HistoryItemRow(
            Long slipId, Integer lineNo, String productName, String category,
            BigDecimal netWeight, String unit, BigDecimal unitPrice, BigDecimal amount, String priceTaxMode) {
        public HistoryItemRow(Long slipId, Integer lineNo, String productName, String category,
                BigDecimal netWeight, String unit, BigDecimal unitPrice, BigDecimal amount) {
            this(slipId,lineNo,productName,category,netWeight,unit,unitPrice,amount,"EXCL");
        }
    }

    /** 退避スキーマを名前昇順で全部。1 つも無ければ空 */
    public List<String> archiveSchemas() {
        return archiveSchemas(jdbc);
    }

    /**
     * カタログから退避スキーマを数える。env（{@link #configuredSchema}）は見ない ——
     * 退避は将来もう一度起こりうるので、<b>実際に在るもの</b>を全部読む。
     *
     * <p>{@code CustomerQuantityAnalysis} も同じ列挙を使う（定義は 1 か所）。</p>
     */
    public static List<String> archiveSchemas(JdbcTemplate jdbc) {
        return jdbc.queryForList("SELECT nspname FROM pg_namespace "
                + "WHERE nspname ~ '^archive_[0-9]{8}$' ORDER BY nspname", String.class);
    }

    /** 統合でこの顧客へ吸収された旧顧客 id（多段も辿る）。自分自身は<b>含まない</b> */
    public List<Long> mergeSourceIds(Long customerId) {
        return mergeChainSourceIds(jdbc, customerId, false);
    }

    /**
     * {@code customers.merged_into_customer_id} の連鎖を辿って、{@code customerId} に行き着く元の id を返す。
     *
     * <p>終点と深さは V79 の {@code recompute_customer_archived_baseline()} と<b>意図的に同じ</b> ——
     * 名前・車号・現在のマスタの単位ではなく id の連鎖だけを見る。退避側の伝票は統合前の
     * {@code customer_id} を持ったままなので、これを辿らないと「統合した客の昔の伝票」が丸ごと消える。</p>
     *
     * @param includeSelf {@code true} なら {@code customerId} 自身も含む（集計の母数を作る用）
     */
    public static List<Long> mergeChainSourceIds(JdbcTemplate jdbc, Long customerId, boolean includeSelf) {
        List<Long> ids = jdbc.queryForList("""
                WITH RECURSIVE chain(src,dst,depth) AS (
                    SELECT id,COALESCE(merged_into_customer_id,id),0 FROM public.customers
                    UNION ALL
                    SELECT ch.src,COALESCE(c.merged_into_customer_id,c.id),ch.depth+1
                    FROM chain ch JOIN public.customers c ON c.id=ch.dst
                    WHERE c.merged_into_customer_id IS NOT NULL AND ch.depth<10
                ), resolved AS (
                    SELECT DISTINCT ON(src) src,dst FROM chain ORDER BY src,depth DESC
                ) SELECT src FROM resolved WHERE dst=? ORDER BY src
                """, Long.class, customerId);
        if (includeSelf) return ids;
        return ids.stream().filter(id -> !java.util.Objects.equals(id, customerId)).collect(Collectors.toList());
    }

    /**
     * 退避スキーマ各 1 段 + public 1 段の {@code UNION ALL}。{@code from}/{@code to} は両方とも省略可。
     *
     * <p><b>作廃（VOID）をここで落とさない。</b> 「あの伝票どこへ行った」を画面から追えるようにするため、
     * 絞り込みは呼び出し側（{@code CustomerHistoryService}）の責務にしてある。</p>
     *
     * <p>退避表には索引が 1 本も無い（{@code CREATE TABLE … AS TABLE} で作った写し）ので、
     * 1 回の呼び出しで退避表を 1 回だけ舐める形にしている。</p>
     */
    public List<HistorySlipRow> historySlips(List<Long> ids, LocalDate from, LocalDate to) {
        List<Long> customerIds = distinctSorted(ids);
        if (customerIds.isEmpty()) return List.of();
        String placeholders = placeholders(customerIds.size());
        String dateWhere = (from == null ? "" : " AND s.transaction_date >= ?")
                + (to == null ? "" : " AND s.transaction_date < ?");

        // {src, schema}。schema=null が public。識別子は SQL へ生で連結するので、
        // カタログ由来であっても連結の直前にもう一度ホワイトリストを通す。
        List<String[]> sources = new ArrayList<>();
        for (String schema : archiveSchemas()) {
            if (!SCHEMA_PATTERN.matcher(schema).matches()) continue;
            if (!tableExists(schema, "slips")) continue;
            sources.add(new String[]{"A", schema});
        }
        sources.add(new String[]{"P", null});

        List<String> branches = new ArrayList<>();
        List<Object> params = new ArrayList<>();
        for (String[] source : sources) {
            String table = source[1] == null ? "public.slips" : quoted(source[1]) + ".slips";
            String schemaLiteral = source[1] == null ? "NULL::text" : "'" + source[1] + "'::text";
            branches.add("SELECT '" + source[0] + "'::text AS src, " + schemaLiteral + " AS src_schema, "
                    + "s.id AS id, s.slip_no AS slip_no, s.transaction_date AS transaction_date, "
                    + "s.slip_type AS slip_type, s.status AS status, s.payment_method AS payment_method, "
                    + "s.total_amount AS total_amount, s.tax_amount AS tax_amount, "
                    + "s.total_net_weight AS total_net_weight, s.operator_name AS operator_name, "
                    + "s.remarks AS remarks, s.customer_name AS customer_name, s.plate_no AS plate_no "
                    + "FROM " + table + " s WHERE s.customer_id IN (" + placeholders + ")" + dateWhere);
            params.addAll(customerIds);
            if (from != null) params.add(Timestamp.valueOf(from.atStartOfDay()));
            if (to != null) params.add(Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        }
        String sql = String.join(" UNION ALL ", branches)
                + " ORDER BY transaction_date DESC, slip_no DESC";
        return jdbc.query(sql, (rs, rowNum) -> new HistorySlipRow(
                rs.getString("src"), rs.getString("src_schema"),
                nullableLong(rs, "id"), nullableInt(rs, "slip_no"),
                nullableDateTime(rs, "transaction_date"),
                rs.getString("slip_type"), rs.getString("status"), rs.getString("payment_method"),
                rs.getBigDecimal("total_amount"), rs.getBigDecimal("tax_amount"),
                rs.getBigDecimal("total_net_weight"),
                rs.getString("operator_name"), rs.getString("remarks"),
                rs.getString("customer_name"), rs.getString("plate_no")), params.toArray());
    }

    /**
     * {@code src}='A' なら {@code schemaOrNull} のスキーマ、'P' なら public の明細。
     *
     * <p>退避表は当時の列構成のままなので、{@code category}（V12）と {@code unit}（V40）は
     * <b>在るとは限らない</b>。無ければ NULL 列として返す（落とさない）。</p>
     */
    public List<HistoryItemRow> historyItems(String src, String schemaOrNull, List<Long> slipIds) {
        List<Long> ids = distinctSorted(slipIds);
        if (ids.isEmpty()) return List.of();
        String table = "public.slip_items";
        String categoryExpr = "si.category";
        String unitExpr = UnitSql.EFFECTIVE_UNIT;
        String priceModeExpr = "si.price_tax_mode";
        if ("A".equals(src)) {
            String schema = schemaOrNull == null ? "" : schemaOrNull.trim();
            if (!SCHEMA_PATTERN.matcher(schema).matches()) {
                log.warn("退避スキーマ名がホワイトリスト外（{}）— 明細は空で返す", schema);
                return List.of();
            }
            if (!tableExists(schema, "slip_items")) return List.of();
            table = quoted(schema) + ".slip_items";
            if (!columnExists(schema, "slip_items", "category")) categoryExpr = "NULL::text";
            if (!columnExists(schema, "slip_items", "unit")) unitExpr = UnitSql.EFFECTIVE_UNIT_WITHOUT_UNIT_COLUMN;
            if (!columnExists(schema, "slip_items", "price_tax_mode")) priceModeExpr = "'EXCL'::text";
        }
        String sql = "SELECT si.slip_id AS slip_id, si.line_no AS line_no, "
                + "si.product_name AS product_name, " + categoryExpr + " AS category, "
                + "si.net_weight AS net_weight, " + unitExpr + " AS unit, "
                + "si.unit_price AS unit_price, si.amount AS amount, " + priceModeExpr + " AS price_tax_mode "
                + "FROM " + table + " si WHERE si.slip_id IN (" + placeholders(ids.size()) + ") "
                + "ORDER BY si.slip_id, si.line_no";
        return jdbc.query(sql, (rs, rowNum) -> new HistoryItemRow(
                nullableLong(rs, "slip_id"), nullableInt(rs, "line_no"),
                rs.getString("product_name"), rs.getString("category"),
                rs.getBigDecimal("net_weight"), rs.getString("unit"),
                rs.getBigDecimal("unit_price"), rs.getBigDecimal("amount"), rs.getString("price_tax_mode")), ids.toArray());
    }

    /** スキーマ名は必ず {@link #SCHEMA_PATTERN} を通してからここへ渡すこと */
    private static String quoted(String identifier) {
        return '"' + identifier + '"';
    }

    private boolean tableExists(String schema, String table) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT to_regclass(?) IS NOT NULL",
                Boolean.class, quoted(schema) + "." + table));
    }

    private boolean columnExists(String schema, String table, String column) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM information_schema.columns "
                        + "WHERE table_schema=? AND table_name=? AND column_name=?)",
                Boolean.class, schema, table, column));
    }

    private static Long nullableLong(ResultSet rs, String column) throws SQLException {
        long value = rs.getLong(column);
        return rs.wasNull() ? null : value;
    }

    private static Integer nullableInt(ResultSet rs, String column) throws SQLException {
        int value = rs.getInt(column);
        return rs.wasNull() ? null : value;
    }

    private static LocalDateTime nullableDateTime(ResultSet rs, String column) throws SQLException {
        Timestamp value = rs.getTimestamp(column);
        return value == null ? null : value.toLocalDateTime();
    }

    private Integer modeWeekday(List<LocalDateTime> visits) {
        Map<DayOfWeek, Integer> counts = new HashMap<>();
        for (LocalDateTime v : visits) {
            counts.merge(v.getDayOfWeek(), 1, Integer::sum);
        }
        return counts.entrySet().stream()
                .max(Map.Entry.<DayOfWeek, Integer>comparingByValue()
                        .thenComparing(e -> -e.getKey().getValue()))
                .map(e -> e.getKey().getValue())
                .orElse(null);
    }

    private String archiveSlipsTable() {
        String schema = resolveSchema();
        return schema.isEmpty() ? null : schema + ".slips";
    }

    private String archiveSlipItemsTable() {
        String schema = resolveSchema();
        return schema.isEmpty() ? null : schema + ".slip_items";
    }

    /** 起動後の最初のアクセスで一度だけ確定する（double-checked locking）。以後はキャッシュを読むだけ */
    private String resolveSchema() {
        String local = resolvedSchema;
        if (local != null) return local;
        synchronized (this) {
            local = resolvedSchema;
            if (local != null) return local;
            local = doResolveSchema();
            resolvedSchema = local;
            return local;
        }
    }

    private String doResolveSchema() {
        String schema = configuredSchema == null ? "" : configuredSchema.trim();
        if (schema.isEmpty()) {
            log.info("app.archive.schema が未設定 — 候補の並び順は public のみで計算する");
            return "";
        }
        if (!SCHEMA_PATTERN.matcher(schema).matches()) {
            log.warn("app.archive.schema={} がホワイトリスト外（archive_YYYYMMDD 形式のみ許可）— "
                    + "public のみで計算する", schema);
            return "";
        }
        try {
            String relation = jdbc.queryForObject(
                    "SELECT coalesce(to_regclass(?)::text, '-')", String.class, schema + ".slips");
            if ("-".equals(relation)) {
                log.info("{}.slips が存在しない — public のみで計算する", schema);
                return "";
            }
            return schema;
        } catch (Exception e) {
            log.warn("archive スキーマの有無を確かめられなかった（{}）— public のみで計算する", e.getMessage());
            return "";
        }
    }

    private static List<Long> distinctSorted(List<Long> ids) {
        if (ids == null || ids.isEmpty()) return List.of();
        return ids.stream().filter(java.util.Objects::nonNull).distinct().sorted().collect(Collectors.toList());
    }

    private static String placeholders(int count) {
        return String.join(",", Collections.nCopies(count, "?"));
    }

    private static Object[] concat(Object[] a, Object[] b) {
        Object[] result = new Object[a.length + b.length];
        System.arraycopy(a, 0, result, 0, a.length);
        System.arraycopy(b, 0, result, a.length, b.length);
        return result;
    }
}
