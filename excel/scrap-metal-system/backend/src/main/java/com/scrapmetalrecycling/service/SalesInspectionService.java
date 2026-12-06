package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.baomidou.mybatisplus.core.conditions.update.UpdateWrapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.PaymentDTO;
import com.scrapmetalrecycling.entity.Customer;
import com.scrapmetalrecycling.entity.Payment;
import com.scrapmetalrecycling.entity.PaymentAllocation;
import com.scrapmetalrecycling.entity.Shipment;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.exception.SlipConflictException;
import com.scrapmetalrecycling.mapper.CustomerMapper;
import com.scrapmetalrecycling.mapper.PaymentAllocationMapper;
import com.scrapmetalrecycling.mapper.PaymentMapper;
import com.scrapmetalrecycling.mapper.ShipmentMapper;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipTestScope;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 売鉄記録の検収画面（裁定 258〔仮番〕）: 期間の売り伝票を明細ごと 1 回で返す・確認済の印・仕切書の合計。
 * 明細の書き換えは {@link SlipService#correctSaleRecord}（計算・売掛金・統計・監査が全部あちらに在る）。
 *
 * <p>一覧の母数は売鉄記録の述語（{@code SalesRecordMapper.SALE_PREDICATE}）より<b>広い</b>:
 * まだ売上に入れていない売り（{@code sale_confirmed_at IS NULL}）も「売上に入っていない」として並べる。
 * 合計を出すのは前端で、売上に入っているものだけを足す（{@code inSales}）。</p>
 */
@Slf4j
@Service
@Transactional
@RequiredArgsConstructor
public class SalesInspectionService {

    private final JdbcTemplate jdbc;
    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final SaleInspectionStore store;
    private final SlipAuditService slipAuditService;
    private final PaymentService paymentService;
    private final ShipmentService shipmentService;
    private final ShipmentMapper shipmentMapper;
    private final PaymentAllocationMapper paymentAllocationMapper;
    private final PaymentMapper paymentMapper;
    private final CustomerMapper customerMapper;
    private final SaleStatementOriginalService originals;
    private final SaleTaxNoticeService taxNotices;

    @Value("${app.sales-record.judgment-epoch:2026-09-01T00:00:00}")
    private String judgmentEpochRaw;

    /**
     * 仕切書と突き合わせ・入金を待つ帳簿の始まり（大王 11-11・裁定 263〔仮番〕）。これより前の日の組は
     * 「旧・未照合」で、仕切待ち・差額あり・入金待ちのどの数にも入れない（開けて直せる・確認できるのは同じ）。
     * 前端は一覧の応答の {@code ledgerStart} を読む（日付を 2 か所に書かない）。
     */
    @Value("${app.sales-record.ledger-start:2026-11-01}")
    private String ledgerStartRaw;

    /** 検索で一度に返す組（日 × 買主）の上限。超えたら新しい日の組からこの数だけ返し、応答に「まだある」と言う */
    @Value("${app.sales-record.search-group-limit:200}")
    private int searchGroupLimit = 200;

    /** 入金の方法（{@code payments.payment_method} に CHECK が無いのでここで守る・PaymentController と同じ 4 つ） */
    static final Set<String> PAYMENT_METHODS = Set.of("BANK_TRANSFER", "CHECK", "CASH", "OFFSET");

    /**
     * 売鉄記録に載る伝票の口径（{@code s}＝slips・{@code c}＝customers・{@code :epoch}）: 売り（区分 SALE）＋ epoch 前の救済行。
     * 一覧と経緯（{@link SaleRecordHistoryService}）が同じ文字列を使う —— 一覧で開ける伝票の経緯が「記録なし」にならないように。
     */
    static final String IN_LEDGER_S =
            "( COALESCE(s.slip_type,'PURCHASE') = 'SALE' OR (s.transaction_date < :epoch AND c.is_sales_partner IS TRUE) )";

    /** 一覧の列（期間の一覧と検索で同じ） */
    static final String SHEET_COLUMNS =
            "SELECT s.id, s.slip_no, s.transaction_date, s.customer_id, s.customer_name, s.slip_type, s.status, s.version, "
            + "       s.tax_rate, s.tax_amount, s.total_amount, s.sale_confirmed_at, s.plate_no, "
            + "       (COALESCE(s.slip_type,'PURCHASE') = 'SALE') AS is_sale, "
            + "       (SELECT sh.invoice_id IS NOT NULL FROM shipments sh WHERE sh.slip_id = s.id AND sh.source = 'SLIP' "
            + "          AND COALESCE(sh.status,'') <> 'voided' LIMIT 1) AS invoiced, "
            + "       (SELECT COALESCE(SUM(pa.allocated_amount),0) FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id "
            + "          WHERE sh.slip_id = s.id AND sh.source = 'SLIP' AND COALESCE(sh.status,'') <> 'voided') AS received ";

    /** 一覧の母数。売り（区分 SALE）＋ epoch 前の救済行（買い手名義の仕入・直せない）。期間の一覧と検索で同じ */
    static final String SHEET_SCOPE =
            "  FROM slips s LEFT JOIN customers c ON c.id = s.customer_id "
            + " WHERE COALESCE(s.status,'SAVED') <> 'VOID' AND " + SlipTestScope.NOT_TEST_S
            + "   AND " + IN_LEDGER_S + " ";

    static final String SHEET_ORDER = " ORDER BY s.transaction_date DESC, s.customer_name, s.slip_no";

    static final String SHEET_SQL = SHEET_COLUMNS + SHEET_SCOPE
            + "   AND s.transaction_date >= :from AND s.transaction_date < :to " + SHEET_ORDER;


    /**
     * 検索（第 3 便 F・全期間）。当たった伝票の<b>組（日 × 買主）を丸ごと</b>返す —— 画面は組で 1 行なので、
     * 当たった 1 枚だけ返すと組の合計が欠ける。金額は 3 つを見る: 1 枚の合計・組の合計・入金 1 回の額。
     * 読み方（打った字 → 金額／番号／車番／品名）は前端の {@code parseLedgerSearch} が 1 か所で決め、ここは構造化された値だけを受ける。
     * 組の鍵は前端の {@code groupKey} と同じ（日付 ＋ 買主 id・買主なしは 0）。
     */
    static final String SEARCH_SQL =
            "WITH base AS ( "
            + "  SELECT s.id, s.slip_no, CAST(s.transaction_date AS date) AS d, COALESCE(s.customer_id, 0) AS cid, "
            + "         COALESCE(s.total_amount, 0) AS total_amount, s.plate_no "
            + SHEET_SCOPE
            + "), grp AS ( "
            + "  SELECT d, cid, SUM(total_amount) AS total FROM base GROUP BY d, cid "
            + "), hit AS ( "
            + "  SELECT DISTINCT b.d, b.cid FROM base b JOIN grp g ON g.d = b.d AND g.cid = b.cid "
            + "   WHERE ( ( CAST(:lo AS numeric) IS NOT NULL AND ( "
            + "             b.total_amount BETWEEN CAST(:lo AS numeric) AND CAST(:hi AS numeric) "
            + "          OR g.total BETWEEN CAST(:lo AS numeric) AND CAST(:hi AS numeric) "
            + "          OR EXISTS (SELECT 1 FROM shipments sh JOIN payment_allocations pa ON pa.shipment_id = sh.id "
            + "                       JOIN payments p ON p.id = pa.payment_id "
            + "                      WHERE sh.slip_id = b.id AND sh.source = 'SLIP' AND COALESCE(sh.status,'') <> 'voided' "
            + "                        AND COALESCE(p.status,'ACTIVE') <> 'VOIDED' "
            + "                        AND p.amount BETWEEN CAST(:lo AS numeric) AND CAST(:hi AS numeric)) "
            // 仕切書の合計（紙の数字を打ったもの・日 × 買主）。伝票の合計と違っていても、紙の額で探せる
            + "          OR EXISTS (SELECT 1 FROM sale_statements st WHERE st.transaction_date = b.d AND st.customer_id = b.cid "
            + "                        AND st.statement_total BETWEEN CAST(:lo AS numeric) AND CAST(:hi AS numeric)) ) ) "
            + "      OR ( CAST(:slipNo AS integer) IS NOT NULL AND b.slip_no = CAST(:slipNo AS integer) ) "
            + "      OR ( CAST(:plate AS text) IS NOT NULL "
            + "           AND LTRIM(regexp_replace(COALESCE(b.plate_no,''), '[^0-9]', '', 'g'), '0') = CAST(:plate AS text) ) "
            + "      OR ( CAST(:like AS text) IS NOT NULL AND EXISTS (SELECT 1 FROM slip_items si WHERE si.slip_id = b.id "
            + "             AND LOWER(normalize(COALESCE(si.product_name,''), NFKC)) LIKE CAST(:like AS text) ESCAPE '!') ) ) "
            // 画面で選んでいる買主・品目は、上限で切る<b>前</b>に組の単位で当てる（切った後に前端で絞ると、
            // 選んだ買主の組が「新しい 200 組」の外に在るとき、絞り込みを変えても永久に出てこない・件数も嘘になる）。
            // 品目は前端の絞り込みと同じ: 組のどれか 1 枚にその品名（完全一致）の行が在れば、その組
            + "     AND ( CAST(:customerId AS bigint) IS NULL OR b.cid = CAST(:customerId AS bigint) ) "
            + "     AND ( CAST(:product AS text) IS NULL OR EXISTS (SELECT 1 FROM base b2 JOIN slip_items si2 ON si2.slip_id = b2.id "
            + "             WHERE b2.d = b.d AND b2.cid = b.cid AND si2.product_name = CAST(:product AS text)) ) "
            + "), top AS ( "
            + "  SELECT d, cid FROM hit ORDER BY d DESC, cid LIMIT :limit "
            + ") "
            + SHEET_COLUMNS.replaceFirst("^SELECT ", "SELECT (SELECT COUNT(*) FROM hit) AS hit_groups, ")
            + SHEET_SCOPE
            + "   AND (CAST(s.transaction_date AS date), COALESCE(s.customer_id, 0)) IN (SELECT d, cid FROM top) "
            + SHEET_ORDER;

    private LocalDateTime epoch() {
        return LocalDateTime.parse(judgmentEpochRaw);
    }

    LocalDate ledgerStart() {
        return LocalDate.parse(ledgerStartRaw);
    }

    /** 派生出荷（売掛金）。作廃の出荷は見ない。同じ伝票に 2 本あれば古い方（{@code findDerivedBySlipId} と同じく 1 本だけ読む） */
    static final String RECEIVABLE_SQL =
            "SELECT DISTINCT ON (sh.slip_id) sh.id, sh.slip_id, sh.shipment_no, sh.total_incl_tax, sh.payment_due_date, sh.status, "
            + "       sh.invoice_id IS NOT NULL AS invoiced, sh.shipment_date, sh.customer_id IS NOT NULL AS has_customer, "
            + "       POSITION(:stamp IN COALESCE(sh.notes,'')) > 0 AS due_manual, "
            + "       (c.sales_closing_day IS NOT NULL AND c.sales_payment_day IS NOT NULL) AS terms_set "
            + "  FROM shipments sh LEFT JOIN customers c ON c.id = sh.customer_id "
            + " WHERE sh.source = 'SLIP' AND COALESCE(sh.status,'') <> 'voided' AND sh.slip_id IN (:ids) "
            + " ORDER BY sh.slip_id, sh.id";

    /**
     * 入金予定日の出どころ（線主 11-11: 約束した日と、系統が仮に置いた日を分ける）。日付の事実だけで決める:
     * 人が変えた印 → MANUAL ／ 買主に締め・支払日が在る → TERMS ／ 翌月末と同じ → NEXT_MONTH_END ／
     * 伝票日＋30 日と同じ → PLUS_30（買主の分からない出荷はこちらを先に見る）／ どれでもない → OTHER（請求ルール・旧い支払条件など）。
     * 仮の期日は NEXT_MONTH_END と PLUS_30 だけ。期日が無ければ null
     */
    static String dueBasisOf(LocalDate due, LocalDate shipDate, boolean hasCustomer, boolean manual, boolean termsSet) {
        if (due == null) return null;
        if (manual) return "MANUAL";
        if (termsSet) return "TERMS";
        if (shipDate == null) return "OTHER";
        LocalDate next = shipDate.plusMonths(1);
        boolean monthEnd = due.equals(next.withDayOfMonth(next.lengthOfMonth()));
        boolean plus30 = due.equals(shipDate.plusDays(30));
        if (!hasCustomer && plus30) return "PLUS_30";
        if (monthEnd) return "NEXT_MONTH_END";
        if (plus30) return "PLUS_30";
        return "OTHER";
    }

    /** 消込（取消した入金は消込行が消えているので、残っているのは生きた入金だけ） */
    public static final String ALLOCATION_SQL =
            "SELECT pa.shipment_id, pa.allocated_amount, p.id AS payment_id, p.payment_date, p.payment_method, p.amount, "
            + "       p.operator_name, p.notes, "
            + "       pa.kind, "
            // 入金の側の「充てた額」は通帳の金だけ（振込手数料として締めた FEE の行は数えない・V210）
            + "       (SELECT COALESCE(SUM(x.allocated_amount),0) FROM payment_allocations x WHERE x.payment_id = p.id AND x.kind = 'PAYMENT') AS allocated_total "
            + "  FROM payment_allocations pa JOIN payments p ON p.id = pa.payment_id "
            + " WHERE pa.shipment_id IN (:sids) AND COALESCE(p.status,'ACTIVE') <> 'VOIDED' "
            + " ORDER BY p.payment_date, p.id";

    @Transactional(readOnly = true)
    public Map<String, Object> sheet(LocalDateTime from, LocalDateTime to) {
        NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(jdbc);
        List<Map<String, Object>> slips = named.queryForList(SHEET_SQL, new MapSqlParameterSource()
                .addValue("epoch", epoch()).addValue("from", from).addValue("to", to));
        Map<String, Object> result = assemble(named, slips);
        result.put("statements", store.statements(from.toLocalDate(), to.toLocalDate()));
        result.put("buyers", buyers(named, slips));
        result.put("ledgerStart", ledgerStart().toString());
        return result;
    }

    /**
     * 検索の条件（どれも無ければ検索しない）。金額は両端を含む・品名は小文字にして含むかで探す。
     * {@code customerId}・{@code productName} は画面で選んでいる買主・品目（探す字ではなく<b>探す範囲</b>。これだけでは検索にならない）。
     */
    public record SearchQuery(BigDecimal amountLo, BigDecimal amountHi, Integer slipNo, String plate, String text,
                              Long customerId, String productName) {
        public SearchQuery {
            plate = plate == null || plate.isBlank() ? null : plate.trim();
            text = text == null || text.isBlank() ? null : text.trim();
            // 品目は前端の絞り込みと同じく完全一致で当てるので、前後の空白も削らない（空だけ「選んでいない」）
            productName = productName == null || productName.isBlank() ? null : productName;
            if (productName != null && productName.length() > 200) throw new IllegalArgumentException("品目の指定が長すぎます");
            if ((amountLo == null) != (amountHi == null)) throw new IllegalArgumentException("金額の範囲は両端を指定してください");
            if (amountLo != null && amountLo.compareTo(amountHi) > 0) throw new IllegalArgumentException("金額の範囲が逆です");
            if (plate != null && !plate.matches("[1-9][0-9]{0,3}")) throw new IllegalArgumentException("車番は 1〜4 桁の数字で指定してください");
            if (text != null && text.length() > 50) throw new IllegalArgumentException("検索の字が長すぎます（50 字まで）");
            if (amountLo == null && slipNo == null && plate == null && text == null) {
                throw new IllegalArgumentException("検索する字がありません");
            }
        }

        /** LIKE の型（% _ と逃がし文字を逃がす・小文字） */
        public String like() {
            if (text == null) return null;
            return "%" + text.toLowerCase(java.util.Locale.ROOT).replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
        }
    }

    /**
     * 全期間から探す（第 3 便 F）。返す形は {@link #sheet} と同じ（当たった組の伝票を丸ごと）＋
     * {@code hitGroups}（当たった組の数）・{@code truncated}（上限を超えて新しい組だけ返したか）。
     * 買主・品目を選んでいれば、どちらの数もその範囲の中で数える。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> search(SearchQuery q) {
        NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(jdbc);
        List<Map<String, Object>> slips = named.queryForList(SEARCH_SQL, new MapSqlParameterSource()
                .addValue("epoch", epoch())
                .addValue("lo", q.amountLo(), java.sql.Types.NUMERIC).addValue("hi", q.amountHi(), java.sql.Types.NUMERIC)
                .addValue("slipNo", q.slipNo(), java.sql.Types.INTEGER)
                .addValue("plate", q.plate(), java.sql.Types.VARCHAR)
                .addValue("like", q.like(), java.sql.Types.VARCHAR)
                .addValue("customerId", q.customerId(), java.sql.Types.BIGINT)
                .addValue("product", q.productName(), java.sql.Types.VARCHAR)
                .addValue("limit", searchGroupLimit));
        long hitGroups = slips.isEmpty() ? 0 : ((Number) slips.get(0).get("hit_groups")).longValue();
        Map<String, Object> result = assemble(named, slips);
        // 仕切書の合計は、返す組の分だけ（全期間ぶんを毎回読まない）
        Set<String> keys = new java.util.HashSet<>();
        LocalDate min = null; LocalDate max = null;
        for (Map<String, Object> s : slips) {
            LocalDate d = ((java.sql.Timestamp) s.get("transaction_date")).toLocalDateTime().toLocalDate();
            if (min == null || d.isBefore(min)) min = d;
            if (max == null || d.isAfter(max)) max = d;
            if (s.get("customer_id") instanceof Number n) keys.add(d + "|" + n.longValue());
        }
        List<SaleInspectionStore.Statement> statements = min == null ? List.of()
                : store.statements(min, max.plusDays(1)).stream().filter(st -> keys.contains(st.date() + "|" + st.customerId())).toList();
        result.put("statements", statements);
        result.put("buyers", buyers(named, slips));
        result.put("ledgerStart", ledgerStart().toString());
        result.put("hitGroups", hitGroups);
        result.put("truncated", hitGroups > searchGroupLimit);
        return result;
    }

    /** 伝票の行から一覧の応答の {@code slips} を組む（明細・写し・確認・売掛金を足す） */
    private Map<String, Object> assemble(NamedParameterJdbcTemplate named, List<Map<String, Object>> slips) {
        List<Long> ids = new ArrayList<>();
        for (Map<String, Object> s : slips) ids.add(((Number) s.get("id")).longValue());

        Map<Long, List<SlipItem>> itemsBySlip = new LinkedHashMap<>();
        if (!ids.isEmpty()) {
            for (SlipItem it : slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                    .in(SlipItem::getSlipId, ids).orderByAsc(SlipItem::getSlipId).orderByAsc(SlipItem::getLineNo))) {
                itemsBySlip.computeIfAbsent(it.getSlipId(), k -> new ArrayList<>()).add(it);
            }
        }
        Map<Long, String> baselines = store.baselines(ids);
        Map<Long, SaleInspectionStore.Check> checks = store.checks(ids);
        Map<Long, Map<String, Object>> receivables = receivables(named, ids);
        // 第 3 便 B: その月の税理士資料をもう作ってあるか（作ってある月の、版より前の日時の伝票だけ印が付く）
        Map<Long, LocalDateTime> dates = new LinkedHashMap<>();
        java.util.Set<String> months = new java.util.LinkedHashSet<>();
        for (Map<String, Object> s : slips) {
            LocalDateTime at = s.get("transaction_date") instanceof java.sql.Timestamp ts ? ts.toLocalDateTime()
                    : s.get("transaction_date") instanceof LocalDateTime l ? l : null;
            // 旧い仕入型の売り（判定日より前・売り先の客）には聞かない: ここでは直せず、「分かった」も書かない（ack・預検 19 と同じ線）
            if (at == null || !Boolean.TRUE.equals(s.get("is_sale"))) continue;
            dates.put(((Number) s.get("id")).longValue(), at);
            months.add(SaleTaxNoticeService.monthOf(at));
        }
        Map<String, SaleTaxNoticeService.Report> taxReports = taxNotices.latestReports(months);
        Map<Long, SaleTaxNoticeService.SlipNotice> taxNotice = taxNotices.notices(dates, taxReports);

        List<Map<String, Object>> out = new ArrayList<>();
        for (Map<String, Object> s : slips) {
            long id = ((Number) s.get("id")).longValue();
            boolean isSale = Boolean.TRUE.equals(s.get("is_sale"));
            boolean invoiced = Boolean.TRUE.equals(s.get("invoiced"));
            BigDecimal received = s.get("received") instanceof BigDecimal b ? b : BigDecimal.ZERO;
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("slipId", id);
            row.put("slipNo", s.get("slip_no"));
            row.put("transactionDate", s.get("transaction_date"));
            row.put("customerId", s.get("customer_id"));
            row.put("customerName", s.get("customer_name"));
            row.put("plateNo", s.get("plate_no"));
            row.put("status", s.get("status"));
            row.put("version", s.get("version"));
            row.put("taxRate", s.get("tax_rate"));
            row.put("taxAmount", s.get("tax_amount"));
            row.put("totalAmount", s.get("total_amount"));
            row.put("inSales", isSale ? s.get("sale_confirmed_at") != null : true);
            row.put("legacy", !isSale);
            row.put("lock", lockOf(isSale, invoiced, received));
            SaleInspectionStore.Check c = checks.get(id);
            row.put("checkedAt", c != null ? c.at() : null);
            row.put("checkedBy", c != null ? c.by() : null);
            row.put("baselineJson", baselines.get(id));
            row.put("items", itemsBySlip.getOrDefault(id, List.of()));
            row.put("receivable", receivables.get(id));
            // 印が無い伝票には鍵ごと載せない（null を「注意なし」と「読めなかった」のどちらにも読ませない）
            if (taxNotice.containsKey(id)) row.put("taxNotice", taxNotice.get(id));
            out.add(row);
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("slips", out);
        // 一覧の「原本あり／なし」の印。生きている原本の結びだけ（中身も小さい絵も運ばない）。検索の結果にも同じ印を付ける
        result.put("originalLinks", originals.activeLinks(ids));
        // 月（yyyy-MM）→ 最新の税理士資料の版と作った時刻。作っていない月は載らない（検索の結果にも同じく載せる）
        // buyers・ledgerStart は呼ぶ側（sheet／search）が足す
        result.put("taxReports", taxReports);
        return result;
    }

    /**
     * 指定した伝票の売掛金と買主の条件だけを読み直す（売鉄記録 v7 第 2 便）。画面は訂正・売上計入・入金・条件の保存の後に
     * これで売掛金の欄だけ差し替え、一覧を丸ごと読み直さない —— 読み直すと、まだ保存していない入力と「元に戻す」が消える。
     * 返す {@code receivables} は伝票 id（文字列）→ 売掛金（派生出荷が無い伝票は null）。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> receivablesOf(List<Long> slipIds) {
        NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(jdbc);
        List<Long> ids = slipIds == null ? List.of() : slipIds.stream().filter(java.util.Objects::nonNull).distinct().toList();
        if (ids.size() > 500) throw new IllegalArgumentException("一度に読める伝票は 500 枚までです");
        Map<Long, Map<String, Object>> rec = receivables(named, ids);
        Map<String, Object> bySlip = new LinkedHashMap<>();
        for (Long id : ids) bySlip.put(String.valueOf(id), rec.get(id));
        List<Map<String, Object>> slips = ids.isEmpty() ? List.of() : named.queryForList(
                "SELECT id, customer_id, (COALESCE(slip_type,'PURCHASE') = 'SALE') AS is_sale FROM slips WHERE id IN (:ids)",
                new MapSqlParameterSource("ids", ids));
        // 直せない印も同じ口径で引き直す（入金が入れば RECEIVED・取り消せば外れる）。一覧の received と同じく生きた消込の合計
        Map<String, Object> locks = new LinkedHashMap<>();
        for (Map<String, Object> sl : slips) {
            long id = ((Number) sl.get("id")).longValue();
            Map<String, Object> r = rec.get(id);
            locks.put(String.valueOf(id), lockOf(Boolean.TRUE.equals(sl.get("is_sale")),
                    r != null && Boolean.TRUE.equals(r.get("invoiced")), r != null ? (BigDecimal) r.get("paid") : BigDecimal.ZERO));
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("receivables", bySlip);
        out.put("locks", locks);
        out.put("buyers", buyers(named, slips));
        return out;
    }

    /** 伝票ごとの売掛金（額・入金予定日・入った入金）。派生出荷が無い伝票（epoch 前の救済行など）は載せない */
    private Map<Long, Map<String, Object>> receivables(NamedParameterJdbcTemplate named, List<Long> ids) {
        Map<Long, Map<String, Object>> bySlip = new HashMap<>();
        if (ids.isEmpty()) return bySlip;
        Map<Long, Map<String, Object>> byShipment = new LinkedHashMap<>();
        for (Map<String, Object> r : named.queryForList(RECEIVABLE_SQL,
                new MapSqlParameterSource("ids", ids).addValue("stamp", ShipmentService.DUE_DATE_CHANGED_STAMP))) {
            Map<String, Object> rec = new LinkedHashMap<>();
            long shipmentId = ((Number) r.get("id")).longValue();
            rec.put("shipmentId", shipmentId);
            rec.put("shipmentNo", r.get("shipment_no"));
            rec.put("total", r.get("total_incl_tax"));
            rec.put("paid", BigDecimal.ZERO);
            rec.put("dueDate", r.get("payment_due_date") != null ? r.get("payment_due_date").toString() : null);
            rec.put("dueBasis", dueBasisOf(
                    r.get("payment_due_date") instanceof java.sql.Date d ? d.toLocalDate() : null,
                    r.get("shipment_date") instanceof java.sql.Timestamp ts ? ts.toLocalDateTime().toLocalDate() : null,
                    Boolean.TRUE.equals(r.get("has_customer")), Boolean.TRUE.equals(r.get("due_manual")),
                    Boolean.TRUE.equals(r.get("terms_set"))));
            rec.put("status", r.get("status"));
            rec.put("invoiced", Boolean.TRUE.equals(r.get("invoiced")));
            rec.put("payments", new ArrayList<Map<String, Object>>());
            byShipment.put(shipmentId, rec);
            bySlip.put(((Number) r.get("slip_id")).longValue(), rec);
        }
        if (byShipment.isEmpty()) return bySlip;
        for (Map<String, Object> a : named.queryForList(ALLOCATION_SQL, new MapSqlParameterSource("sids", byShipment.keySet()))) {
            Map<String, Object> rec = byShipment.get(((Number) a.get("shipment_id")).longValue());
            BigDecimal allocated = (BigDecimal) a.get("allocated_amount");
            // 振込手数料として締めた分（FEE）も伝票の側では「払われた」に数える（組は入金済で錠・261③）
            rec.put("paid", ((BigDecimal) rec.get("paid")).add(allocated));
            boolean fee = "FEE".equals(a.get("kind"));
            long paymentId = ((Number) a.get("payment_id")).longValue();
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> list = (List<Map<String, Object>>) rec.get("payments");
            Map<String, Object> same = list.stream().filter(x -> Long.valueOf(paymentId).equals(x.get("paymentId"))).findFirst().orElse(null);
            if (same != null) {
                // 同じ入金の下の通帳の分と手数料の分は 1 件にまとめる（経緯は「入金 ¥X ＋手数料 ¥Y」の 1 行）
                String key = fee ? "fee" : "allocated";
                same.put(key, ((BigDecimal) same.get(key)).add(allocated));
                continue;
            }
            Map<String, Object> pay = new LinkedHashMap<>();
            pay.put("paymentId", ((Number) a.get("payment_id")).longValue());
            pay.put("paymentDate", a.get("payment_date") != null ? a.get("payment_date").toString() : null);
            pay.put("method", a.get("payment_method"));
            pay.put("allocated", fee ? BigDecimal.ZERO : allocated);
            pay.put("fee", fee ? allocated : BigDecimal.ZERO);
            pay.put("amount", a.get("amount"));
            // どの出荷にも充てていない分（前受の残り）。取消の前に「ほかの組」と分けて見せる（線主 11-11 (b)）
            BigDecimal total = a.get("amount") instanceof BigDecimal amt ? amt : BigDecimal.ZERO;
            pay.put("unapplied", total.subtract((BigDecimal) a.get("allocated_total")).max(BigDecimal.ZERO));
            pay.put("operatorName", a.get("operator_name"));
            pay.put("notes", a.get("notes"));
            list.add(pay);
        }
        return bySlip;
    }

    /** 一覧に出てくる買主の締め・支払の条件（未設定は null のまま返す） */
    private List<Map<String, Object>> buyers(NamedParameterJdbcTemplate named, List<Map<String, Object>> slips) {
        Set<Long> customerIds = new LinkedHashSet<>();
        for (Map<String, Object> s : slips) {
            if (s.get("customer_id") instanceof Number n) customerIds.add(n.longValue());
        }
        List<Map<String, Object>> out = new ArrayList<>();
        if (customerIds.isEmpty()) return out;
        for (Map<String, Object> c : named.queryForList(
                "SELECT id, sales_closing_day, sales_payment_day FROM customers WHERE id IN (:ids) ORDER BY id",
                new MapSqlParameterSource("ids", customerIds))) {
            Map<String, Object> b = new LinkedHashMap<>();
            b.put("customerId", ((Number) c.get("id")).longValue());
            b.put("closingDay", c.get("sales_closing_day"));
            b.put("paymentDay", c.get("sales_payment_day"));
            out.add(b);
        }
        return out;
    }

    /** 直せない理由（null＝直せる）。判断の正本は保存時の {@link ReceivableEditGuard}。ここは画面に先に見せるための写し */
    static String lockOf(boolean isSale, boolean invoiced, BigDecimal received) {
        if (!isSale) return "LEGACY";
        if (invoiced) return "INVOICED";
        if (received != null && received.signum() > 0) return "RECEIVED";
        return null;
    }

    /**
     * 確認済にする（1 台でも、同じ日・同じ買主の全部でも）。1 台でも条件に合わなければ何も付けない。
     * 条件: 売りの伝票・作廃でない・売上に入っている・正味がマイナスの行が無い・版数が画面と同じ。
     */
    public int check(List<SlipRef> refs, String by) {
        List<Slip> slips = new ArrayList<>();
        for (SlipRef ref : refs) {
            jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", ref.slipId());
            Slip slip = slipMapper.selectById(ref.slipId());
            if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + ref.slipId());
            if (!"SALE".equals(slip.getSlipType()) || "VOID".equals(slip.getStatus())) {
                throw new IllegalArgumentException("売りの伝票だけ確認できます（伝票No." + slip.getSlipNo() + "）");
            }
            if (slip.getSaleConfirmedAt() == null) {
                throw new IllegalArgumentException("売上に入っていない伝票は確認できません。先に「売上に入れる」を押してください（伝票No." + slip.getSlipNo() + "）");
            }
            if (ref.version() == null || !ref.version().equals(slip.getVersion())) {
                throw new SlipConflictException("ほかの画面で直されました。読み込み直してから確認してください（伝票No." + slip.getSlipNo() + "）");
            }
            for (SlipItem it : slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>().eq(SlipItem::getSlipId, slip.getId()))) {
                if (it.getNetWeight() != null && it.getNetWeight().signum() < 0) {
                    throw new IllegalArgumentException("正味がマイナスの行があるので確認できません（伝票No." + slip.getSlipNo() + "）");
                }
            }
            slips.add(slip);
        }
        int n = 0;
        for (Slip slip : slips) {
            if (store.check(slip.getId(), by)) {
                n++;
                slipAuditService.logAction(slip, "SALE_CHECK", null, by);
            }
        }
        return n;
    }

    /** 「修正する」: 確認済の印を外す */
    public boolean uncheck(long slipId, String by) {
        Slip slip = slipMapper.selectById(slipId);
        if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
        boolean removed = store.uncheck(slipId);
        if (removed) slipAuditService.logAction(slip, "SALE_UNCHECK", null, by);
        return removed;
    }

    public record SlipRef(Long slipId, Integer version) {}

    /** 仕切書の合計。null・空なら消す。0〜99 億円の整数だけ */
    public void putStatement(LocalDate date, long customerId, BigDecimal total, String by) {
        if (date == null) throw new IllegalArgumentException("日付がありません");
        if (total == null) {
            store.deleteStatement(date, customerId);
            return;
        }
        if (total.stripTrailingZeros().scale() > 0 || total.signum() < 0 || total.compareTo(new BigDecimal("9999999999")) > 0) {
            throw new IllegalArgumentException("仕切書の合計は 0 以上の整数（円）で入れてください");
        }
        store.putStatement(date, customerId, total, by);
    }

    // ========== 入金（売鉄記録 v7 第 2 便） ==========

    /** {@code requestKey}: 入金の窓を開くたびに前端が作る請求の鍵（同じ鍵は 1 本しか入金しない・null は古い画面＝鍵なし） */
    /**
     * 入金の請求。{@code fee} は入金が選んだ伝票の残より少ない時に、人が「振込手数料として締める」を選んだ差額（裁定 261③）。
     * 無し・0 は「残りは未収で残す」（今までの一部入金）。在れば後端が「残 − 入金額」と 1 円単位で突き合わせる。
     */
    public record PaymentBody(Long customerId, List<Long> slipIds, BigDecimal amount, LocalDate paymentDate,
                              String method, String notes, String requestKey, BigDecimal fee) {
        /** 手数料を選ばない入金（今までの形） */
        public PaymentBody(Long customerId, List<Long> slipIds, BigDecimal amount, LocalDate paymentDate,
                           String method, String notes, String requestKey) {
            this(customerId, slipIds, amount, paymentDate, method, notes, requestKey, null);
        }
    }

    /**
     * 入金の取消（売鉄記録 v7 第 2 便・線主 11-11 の口径）。1 本の入金は通帳の 1 行なので、<b>まるごと</b>外す
     * （ほかの組に充てた分だけ残す取消はしない —— 残すと入金の合計が通帳と合わなくなる）。
     * 外す前に充てていた伝票を控え、伝票ごとに経過（{@code slip_audit_log}・{@code SALE_PAYMENT_VOID}）へ 1 行残す。
     * 取り消し本体は入金の画面と同じ {@link PaymentService#voidPayment}。
     */
    public Map<String, Object> voidPayment(long paymentId, String by) {
        List<Long> slipIds = jdbc.queryForList(
                "SELECT DISTINCT sh.slip_id FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id "
                        + "WHERE pa.payment_id = ? AND sh.slip_id IS NOT NULL ORDER BY sh.slip_id", Long.class, paymentId);
        paymentService.voidPayment(paymentId, by);
        for (Long slipId : slipIds) {
            Slip slip = slipMapper.selectById(slipId);
            if (slip != null) slipAuditService.logAction(slip, "SALE_PAYMENT_VOID", null, by);
        }
        log.info("売鉄記録の入金取消: paymentId={} 伝票={}件 by={}", paymentId, slipIds.size(), by);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("paymentId", paymentId);
        out.put("slipIds", slipIds);
        return out;
    }

    /**
     * 入金を記録し、<b>選んだ伝票だけ</b>へ並べた順に充てる（1 つのトランザクション）。
     *
     * <p>入金の画面（{@code /payments}）の既定は「同じ買主の古い未収から順に（FIFO）」だが、ここでは使わない
     * —— 11 月より前の売りには入金を記録していない「入金待ち」が残っていて、FIFO だとそちらへ吸われる。
     * 選んだ伝票の残りの合計を超える額は断る（余りを黙って前受けにしない）。</p>
     */
    public Map<String, Object> recordPayment(PaymentBody body, String by) {
        if (body == null || body.customerId() == null) throw new IllegalArgumentException("買主がありません");
        if (body.slipIds() == null || body.slipIds().isEmpty()) throw new IllegalArgumentException("入金を充てる伝票を選んでください");
        BigDecimal amount = body.amount();
        if (amount == null || amount.signum() <= 0 || amount.stripTrailingZeros().scale() > 0
                || amount.compareTo(new BigDecimal("9999999999")) > 0) {
            throw new IllegalArgumentException("入金額は 1 円以上の整数（円）で入れてください");
        }
        String method = body.method() == null || body.method().isBlank() ? "BANK_TRANSFER" : body.method();
        if (!PAYMENT_METHODS.contains(method)) throw new IllegalArgumentException("入金の方法が分かりません: " + method);
        if (body.paymentDate() != null && body.paymentDate().isAfter(com.scrapmetalrecycling.util.JstBusinessDate.today())) {
            throw new IllegalArgumentException("入金日に先の日付は入れられません");
        }

        BigDecimal fee = body.fee() == null || body.fee().signum() == 0 ? null : body.fee();
        if (fee != null && (fee.signum() < 0 || fee.stripTrailingZeros().scale() > 0)) {
            throw new IllegalArgumentException("振込手数料は 1 円以上の整数（円）で入れてください");
        }
        List<Long> order = new ArrayList<>(new LinkedHashSet<>(body.slipIds()));
        String requestKey = body.requestKey() == null || body.requestKey().isBlank() ? null : body.requestKey();
        if (requestKey != null) {
            Map<String, Object> replay = claimPaymentRequest(requestKey, paymentBodyHash(body, method, order), by);
            if (replay != null) return replay;
        }
        List<PaymentDTO.AllocationRequest> plan = new ArrayList<>();
        BigDecimal left = amount;
        BigDecimal openTotal = BigDecimal.ZERO;
        List<long[]> slipToShipment = new ArrayList<>();
        // 振込手数料として締めるときの、伝票ごとの残（入金を充てた後の残りを FEE で埋める）
        Map<Long, BigDecimal> openByShipment = new LinkedHashMap<>();
        Map<Long, Slip> slipByShipment = new HashMap<>();
        Set<LocalDate> groupDays = new LinkedHashSet<>();
        for (Long slipId : order) {
            jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", slipId);
            Slip slip = slipMapper.selectById(slipId);
            if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
            if (!"SALE".equals(slip.getSlipType()) || "VOID".equals(slip.getStatus())) {
                throw new IllegalArgumentException("売りの伝票だけに入金を充てられます（伝票No." + slip.getSlipNo() + "）");
            }
            if (!body.customerId().equals(slip.getCustomerId())) {
                throw new IllegalArgumentException("ほかの買主の伝票が混ざっています（伝票No." + slip.getSlipNo() + "）");
            }
            if (slip.getTransactionDate() != null) groupDays.add(slip.getTransactionDate().toLocalDate());
            Shipment listed = shipmentService.findDerivedBySlipId(slipId);
            Shipment shipment = listed != null ? shipmentMapper.lockById(listed.getId()) : null;
            if (shipment == null || "voided".equals(shipment.getStatus())) {
                throw new IllegalStateException("この伝票には売掛金がまだ立っていません（伝票No." + slip.getSlipNo() + "）");
            }
            BigDecimal due = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
            BigDecimal open = due.subtract(paid != null ? paid : BigDecimal.ZERO);
            if (open.signum() <= 0) continue;
            openTotal = openTotal.add(open);
            openByShipment.put(shipment.getId(), open);
            slipByShipment.put(shipment.getId(), slip);
            if (left.signum() > 0) {
                BigDecimal take = left.min(open);
                plan.add(PaymentDTO.AllocationRequest.builder().shipmentId(shipment.getId()).amount(take).build());
                slipToShipment.add(new long[]{slipId, shipment.getId()});
                left = left.subtract(take);
            }
        }
        if (openTotal.signum() <= 0) throw new IllegalStateException("選んだ伝票はもう全部入金済みです");
        if (amount.compareTo(openTotal) > 0) {
            throw new IllegalArgumentException(String.format("入金額 ¥%,d が選んだ伝票の残り ¥%,d を超えています",
                    amount.longValueExact(), openTotal.longValue()));
        }
        // 少なく入った差額を「振込手数料として締める」（261③）。人が選んだときだけ・1 組（同じ日 × 買主）ずつ・額は残 − 入金額ちょうど
        if (fee != null) {
            if (groupDays.size() > 1) {
                throw new IllegalArgumentException("振込手数料で締めるのは 1 組ずつです（同じ日の仕切だけを選んでください）");
            }
            BigDecimal shortBy = openTotal.subtract(amount);
            if (fee.compareTo(shortBy) != 0) {
                throw new IllegalArgumentException(String.format("振込手数料 ¥%,d が残りとの差 ¥%,d と合いません",
                        fee.longValueExact(), shortBy.longValue()));
            }
        }
        String notes = body.notes();
        if (fee != null) {
            String feeNote = String.format("振込手数料 ¥%,d", fee.longValueExact());
            notes = notes == null || notes.isBlank() ? feeNote : notes + " / " + feeNote;
        }

        PaymentDTO saved = paymentService.recordPayment(PaymentDTO.builder()
                .customerId(body.customerId()).amount(amount).paymentDate(body.paymentDate())
                .paymentMethod(method).notes(notes).autoAllocate(false).build(), by);
        paymentService.manualAllocate(saved.getId(), plan);
        if (fee != null) closeAsFee(saved.getId(), feesAfter(openByShipment, plan), slipByShipment, openByShipment, by);

        List<Map<String, Object>> allocated = new ArrayList<>();
        for (int i = 0; i < plan.size(); i++) {
            Map<String, Object> a = new LinkedHashMap<>();
            a.put("slipId", slipToShipment.get(i)[0]);
            a.put("shipmentId", slipToShipment.get(i)[1]);
            a.put("amount", plan.get(i).getAmount());
            allocated.add(a);
        }
        log.info("売鉄記録の入金: customerId={} amount={} 充当={}件 手数料={} by={}", body.customerId(), amount, plan.size(), fee, by);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("paymentId", saved.getId());
        out.put("allocations", allocated);
        if (fee != null) out.put("fee", fee);
        if (requestKey != null) {
            try {
                jdbc.update("UPDATE sale_payment_requests SET payment_id=?, result_json=? WHERE request_key=?",
                        saved.getId(), PAYMENT_JSON.writeValueAsString(out), requestKey);
            } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
                throw new IllegalStateException("入金の結果を控えられませんでした", e);
            }
        }
        return out;
    }

    /** 入金を充てた後に残る額（伝票ごと）＝振込手数料として埋める額 */
    private static List<PaymentDTO.AllocationRequest> feesAfter(Map<Long, BigDecimal> openByShipment, List<PaymentDTO.AllocationRequest> plan) {
        Map<Long, BigDecimal> rest = new LinkedHashMap<>(openByShipment);
        for (PaymentDTO.AllocationRequest p : plan) rest.merge(p.getShipmentId(), p.getAmount().negate(), BigDecimal::add);
        List<PaymentDTO.AllocationRequest> fees = new ArrayList<>();
        rest.forEach((sid, r) -> {
            if (r.signum() > 0) fees.add(PaymentDTO.AllocationRequest.builder().shipmentId(sid).amount(r).build());
        });
        return fees;
    }

    /**
     * 差額を振込手数料として締め（261③）、締めた伝票ごとに監査を 1 行書く。new_data にこの回の数字を残す —— 入金を取り消して
     * FEE の行が消えても、「いつ・誰が・いくら手数料で締めたか」を監査だけで復元できるように（線主 11-13 追記）。
     * 入金の記録と「配分を直す」の 2 か所が使う。
     */
    private void closeAsFee(long paymentId, List<PaymentDTO.AllocationRequest> fees, Map<Long, Slip> slipByShipment,
                            Map<Long, BigDecimal> openByShipment, String by) {
        paymentService.closeShortAsFee(paymentId, fees);
        for (PaymentDTO.AllocationRequest f : fees) {
            Slip s = slipByShipment.get(f.getShipmentId());
            if (s == null) continue;
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("fee", f.getAmount());
            data.put("paymentId", paymentId);
            data.put("shipmentId", f.getShipmentId());
            data.put("remainingBefore", openByShipment.get(f.getShipmentId()));
            slipAuditService.logActionData(s, "SALE_PAYMENT_FEE", data, by);
        }
    }

    // ========== 配分を直す（同じ買主の、挂け違えた組へ入金を移す・線主 11-16・大王 11-16 問答卡） ==========

    /**
     * 「配分を直す」の請求。{@code slipIds}＝移す先の伝票（並べた順に充てる・入金の記録と同じ）。
     * {@code fee}＝新しい充て方で残が出た時に人が選び直した振込手数料（無し＝未収で残す）。
     * {@code token}＝窓を開いた時に読んだ今の充て方（{@link #reallocationOf}）。開いた後に誰かが直していれば断る。
     */
    public record ReallocBody(List<Long> slipIds, BigDecimal fee, String token) {}

    /** 監査・応答に残す 1 つの充て先（伝票ごと） */
    private record Share(Long slipId, Integer slipNo, String date, long shipmentId, BigDecimal amount, BigDecimal fee) {
        Map<String, Object> toMap() {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("slipId", slipId);
            m.put("slipNo", slipNo);
            m.put("date", date);
            m.put("shipmentId", shipmentId);
            m.put("amount", amount);
            if (fee.signum() > 0) m.put("fee", fee);
            return m;
        }
    }

    static final String REALLOC_OUTSIDE = "この入金は売鉄記録の外（入金の画面）でも充てています。ここでは直せないので、入金の画面で取り消して入れ直してください";

    /**
     * 配分を直す窓が開く時に読む: 入金の額・日・方法と、今どの伝票へいくら（手数料はいくら）充てているか。
     * 直せない入金なら {@code blocked} に理由（どこで何を先に取り消すか）を入れる。期間の外の伝票も出す（一覧に無くても前→後に並べる）。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> reallocationOf(long paymentId) {
        Payment p = paymentMapper.selectById(paymentId);
        if (p == null) throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        List<PaymentAllocation> allocs = paymentAllocationMapper.findByPaymentId(paymentId);
        Map<Long, Shipment> ships = new LinkedHashMap<>();
        for (PaymentAllocation a : allocs) ships.computeIfAbsent(a.getShipmentId(), shipmentMapper::selectById);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("paymentId", p.getId());
        out.put("customerId", p.getCustomerId());
        out.put("amount", p.getAmount());
        out.put("paymentDate", p.getPaymentDate() == null ? null : p.getPaymentDate().toString());
        out.put("method", p.getPaymentMethod());
        out.put("current", sharesOf(allocs, ships).stream().map(Share::toMap).toList());
        out.put("token", reallocToken(allocs));
        out.put("blocked", reallocBlock(p, allocs, ships));
        return out;
    }

    /**
     * 入金 1 本の充て先を、同じ買主の別の組へ移す（入金の日・額・方法・備考の本文は動かさない）。
     *
     * <p>手順は 1 つのトランザクション: 今の充当を PAYMENT・FEE とも全部ほどく（{@link PaymentService#unallocateAll}）→
     * 選んだ伝票へ並べた順に充て直す（{@link PaymentService#manualAllocate}）→ 人が選んだ時だけ差額を手数料で締め直す。
     * 出荷の状態（入金済の錠）は新しい充て方で決め直る。関わった伝票（前と後の和）ごとに {@code SALE_PAYMENT_REALLOC} を残す
     * （new_data に前・後の額・手数料。入金を取り消しても残る＝#1619 と同じ）。</p>
     *
     * <p>断るもの: 取消済み／売鉄記録の外にも充てた入金／前か後が請求書に載っている／選んだ組の残に入りきらない（組を足させる）／
     * ほかの買主の伝票／手数料が差と合わない・2 組以上。断った時は何も動かない。
     * 同じ充て方をもう一度送ったら何もせず {@code changed=false}（返事が届かず押し直しても 2 回目は書かない）。</p>
     */
    public Map<String, Object> reallocatePayment(long paymentId, ReallocBody body, String by) {
        if (body == null || body.slipIds() == null || body.slipIds().isEmpty()) throw new IllegalArgumentException("充てる組を選んでください");
        BigDecimal fee = body.fee() == null || body.fee().signum() == 0 ? null : body.fee();
        if (fee != null && (fee.signum() < 0 || fee.stripTrailingZeros().scale() > 0)) {
            throw new IllegalArgumentException("振込手数料は 1 円以上の整数（円）で入れてください");
        }
        Payment p = paymentMapper.lockById(paymentId);   // 取消（PaymentService.voidPayment）と同じ錠

        if (p == null) throw new ResourceNotFoundException("入金記録が見つかりません: " + paymentId);
        if ("VOIDED".equals(p.getStatus())) throw new IllegalStateException("この入金は取り消し済みです。充て先は直せません");
        List<PaymentAllocation> allocs = paymentAllocationMapper.findByPaymentId(paymentId);
        // 今の充て先の出荷を先に錠で取る（判断と書き換えの間に、ほかの入金や改単で額が動かない）
        Map<Long, Shipment> ships = new LinkedHashMap<>();
        for (PaymentAllocation a : allocs) ships.computeIfAbsent(a.getShipmentId(), shipmentMapper::lockById);
        String block = reallocBlock(p, allocs, ships);
        if (block != null) throw new IllegalStateException(block);
        // この入金が今その出荷に入れている額（入金＋手数料）＝移す前提で「無かったこと」にして残を数える
        Map<Long, BigDecimal> mine = new HashMap<>();
        for (PaymentAllocation a : allocs) mine.merge(a.getShipmentId(), a.getAllocatedAmount(), BigDecimal::add);

        List<Long> order = new ArrayList<>(new LinkedHashSet<>(body.slipIds()));
        BigDecimal amount = p.getAmount();
        List<PaymentDTO.AllocationRequest> plan = new ArrayList<>();
        BigDecimal left = amount;
        BigDecimal openTotal = BigDecimal.ZERO;
        Map<Long, BigDecimal> openByShipment = new LinkedHashMap<>();
        Map<Long, Slip> slipByShipment = new HashMap<>();
        Set<LocalDate> groupDays = new LinkedHashSet<>();
        for (Long slipId : order) {
            jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", slipId);
            Slip slip = slipMapper.selectById(slipId);
            if (slip == null) throw new ResourceNotFoundException("伝票未找到: " + slipId);
            if (!"SALE".equals(slip.getSlipType()) || "VOID".equals(slip.getStatus())) {
                throw new IllegalArgumentException("売りの伝票だけに入金を充てられます（伝票No." + slip.getSlipNo() + "）");
            }
            if (!p.getCustomerId().equals(slip.getCustomerId())) {
                throw new IllegalArgumentException("ほかの買主の伝票が混ざっています（伝票No." + slip.getSlipNo()
                        + "）。買主を挂け違えた時は、入金を取り消して正しい買主で入れ直してください");
            }
            if (slip.getTransactionDate() != null) groupDays.add(slip.getTransactionDate().toLocalDate());
            Shipment listed = shipmentService.findDerivedBySlipId(slipId);
            Shipment shipment = listed != null ? shipmentMapper.lockById(listed.getId()) : null;
            if (shipment == null || "voided".equals(shipment.getStatus())) {
                throw new IllegalStateException("この伝票には売掛金がまだ立っていません（伝票No." + slip.getSlipNo() + "）");
            }
            if (shipment.getInvoiceId() != null) throw new IllegalStateException(invoicedMessage(slip, shipment));
            BigDecimal due = shipment.getTotalInclTax() != null ? shipment.getTotalInclTax() : BigDecimal.ZERO;
            BigDecimal paid = paymentAllocationMapper.sumAllocatedByShipmentId(shipment.getId());
            BigDecimal open = due.subtract(paid != null ? paid : BigDecimal.ZERO).add(mine.getOrDefault(shipment.getId(), BigDecimal.ZERO));
            if (open.signum() <= 0) continue;
            openTotal = openTotal.add(open);
            openByShipment.put(shipment.getId(), open);
            slipByShipment.put(shipment.getId(), slip);
            if (left.signum() > 0) {
                BigDecimal take = left.min(open);
                plan.add(PaymentDTO.AllocationRequest.builder().shipmentId(shipment.getId()).amount(take).build());
                left = left.subtract(take);
            }
        }
        if (openTotal.signum() <= 0) throw new IllegalStateException("選んだ組はもう全部入金済みです");
        if (amount.compareTo(openTotal) > 0) {
            throw new IllegalArgumentException(String.format("入金 ¥%,d が選んだ組の残り ¥%,d に入りきりません。組を足してください",
                    amount.longValue(), openTotal.longValue()));
        }
        if (fee != null) {
            if (groupDays.size() > 1) {
                throw new IllegalArgumentException("振込手数料で締めるのは 1 組ずつです（同じ日の仕切だけを選んでください）");
            }
            BigDecimal shortBy = openTotal.subtract(amount);
            if (fee.compareTo(shortBy) != 0) {
                throw new IllegalArgumentException(String.format("振込手数料 ¥%,d が残りとの差 ¥%,d と合いません",
                        fee.longValueExact(), shortBy.longValue()));
            }
        }
        List<PaymentDTO.AllocationRequest> fees = fee != null ? feesAfter(openByShipment, plan) : List.of();

        List<Share> before = sharesOf(allocs, ships);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("paymentId", paymentId);
        if (sameShares(allocs, plan, fees)) {
            out.put("changed", false);
            out.put("after", before.stream().map(Share::toMap).toList());
            return out;
        }
        if (body.token() == null || !body.token().equals(reallocToken(allocs))) {
            throw new IllegalStateException("窓を開いた後に、この入金の充て先が変わっています。読み直してから直してください");
        }

        paymentService.unallocateAll(paymentId);
        paymentService.manualAllocate(paymentId, plan);
        if (!fees.isEmpty()) closeAsFee(paymentId, fees, slipByShipment, openByShipment, by);
        String notes = withFeeNote(p.getNotes(), fee);
        if (!java.util.Objects.equals(notes, p.getNotes())) jdbc.update("UPDATE payments SET notes=? WHERE id=?", notes, paymentId);

        List<PaymentAllocation> now = paymentAllocationMapper.findByPaymentId(paymentId);
        Map<Long, Shipment> nowShips = new LinkedHashMap<>(ships);
        for (PaymentAllocation a : now) nowShips.computeIfAbsent(a.getShipmentId(), shipmentMapper::selectById);
        List<Share> after = sharesOf(now, nowShips);
        Map<String, Object> data = new LinkedHashMap<>();
        // 1 回の直しの印。関わった伝票ごとに同じ中身を書くので、経緯はこれで 1 件に畳む（時刻は行ごとに微妙にずれる）
        data.put("reallocId", java.util.UUID.randomUUID().toString());
        data.put("paymentId", paymentId);
        data.put("amount", amount);
        data.put("paymentDate", p.getPaymentDate() == null ? null : p.getPaymentDate().toString());
        data.put("method", p.getPaymentMethod());
        data.put("before", before.stream().map(Share::toMap).toList());
        data.put("after", after.stream().map(Share::toMap).toList());
        Set<Long> touched = new LinkedHashSet<>();
        for (Share x : before) if (x.slipId() != null) touched.add(x.slipId());
        for (Share x : after) if (x.slipId() != null) touched.add(x.slipId());
        for (Long slipId : touched) {
            Slip slip = slipMapper.selectById(slipId);
            if (slip != null) slipAuditService.logActionData(slip, "SALE_PAYMENT_REALLOC", data, by);
        }
        log.info("売鉄記録の配分を直した: paymentId={} 前={}件 後={}件 手数料={} by={}", paymentId, before.size(), after.size(), fee, by);
        out.put("changed", true);
        out.put("before", data.get("before"));
        out.put("after", data.get("after"));
        if (fee != null) out.put("fee", fee);
        return out;
    }

    /** 直せない理由（無ければ null）。取消済み・売鉄記録の外（伝票の無い出荷・別の買主・売りでない）・請求書に載っている */
    private String reallocBlock(Payment p, List<PaymentAllocation> allocs, Map<Long, Shipment> ships) {
        if ("VOIDED".equals(p.getStatus())) return "この入金は取り消し済みです。充て先は直せません";
        for (PaymentAllocation a : allocs) {
            Shipment sh = ships.get(a.getShipmentId());
            if (sh == null || sh.getSlipId() == null) return REALLOC_OUTSIDE;
            Slip slip = slipMapper.selectById(sh.getSlipId());
            if (slip == null || !"SALE".equals(slip.getSlipType()) || !java.util.Objects.equals(slip.getCustomerId(), p.getCustomerId())) {
                return REALLOC_OUTSIDE;
            }
        }
        for (PaymentAllocation a : allocs) {
            Shipment sh = ships.get(a.getShipmentId());
            if (sh.getInvoiceId() != null) return invoicedMessage(slipMapper.selectById(sh.getSlipId()), sh);
        }
        return null;
    }

    /** 請求書に載った組は止めて、先に取り消す所を言う（{@link ReceivableEditGuard} と同じ言い方・裁定 266 の考え方） */
    private String invoicedMessage(Slip slip, Shipment sh) {
        String invoiceNo = shipmentService.receivableState(sh).invoiceNo();
        return String.format("伝票No.%s は請求書 %s に載っているため充て先を直せません。先に「請求書」画面で該当の請求書を取り消してから直してください"
                        + "（請求書の取消は管理者権限が必要です）。",
                slip != null ? slip.getSlipNo() : "?", invoiceNo != null ? "No." + invoiceNo : "（番号不明・出荷 " + sh.getShipmentNo() + "）");
    }

    /** 充当の行を伝票ごとに畳む（入金と手数料を分けて） */
    private List<Share> sharesOf(List<PaymentAllocation> allocs, Map<Long, Shipment> ships) {
        Map<Long, BigDecimal[]> by = new LinkedHashMap<>();
        for (PaymentAllocation a : allocs) {
            BigDecimal[] v = by.computeIfAbsent(a.getShipmentId(), k -> new BigDecimal[]{BigDecimal.ZERO, BigDecimal.ZERO});
            int i = PaymentAllocation.KIND_FEE.equals(a.getKind()) ? 1 : 0;
            v[i] = v[i].add(a.getAllocatedAmount());
        }
        List<Share> out = new ArrayList<>();
        by.forEach((sid, v) -> {
            Shipment sh = ships.get(sid);
            Slip slip = sh != null && sh.getSlipId() != null ? slipMapper.selectById(sh.getSlipId()) : null;
            out.add(new Share(slip != null ? slip.getId() : null, slip != null ? slip.getSlipNo() : null,
                    slip != null && slip.getTransactionDate() != null ? slip.getTransactionDate().toLocalDate().toString() : null,
                    sid, v[0], v[1]));
        });
        return out;
    }

    /** 今の充て方を 1 本の文字列に（窓を開いた時と押した時で比べる。順番は出荷 id・種別で揃える） */
    private static String reallocToken(List<PaymentAllocation> allocs) {
        return allocs.stream()
                .map(a -> a.getShipmentId() + ":" + (PaymentAllocation.KIND_FEE.equals(a.getKind()) ? "F" : "P") + ":"
                        + a.getAllocatedAmount().stripTrailingZeros().toPlainString())
                .sorted().reduce((x, y) -> x + "," + y).orElse("");
    }

    /** 新しい充て方が今と同じか（出荷ごとの入金・手数料の額で比べる） */
    private static boolean sameShares(List<PaymentAllocation> allocs, List<PaymentDTO.AllocationRequest> plan,
                                      List<PaymentDTO.AllocationRequest> fees) {
        Map<String, BigDecimal> now = new HashMap<>();
        for (PaymentAllocation a : allocs) {
            now.merge(a.getShipmentId() + (PaymentAllocation.KIND_FEE.equals(a.getKind()) ? "F" : "P"), a.getAllocatedAmount(), BigDecimal::add);
        }
        Map<String, BigDecimal> next = new HashMap<>();
        for (PaymentDTO.AllocationRequest r : plan) next.merge(r.getShipmentId() + "P", r.getAmount(), BigDecimal::add);
        for (PaymentDTO.AllocationRequest r : fees) next.merge(r.getShipmentId() + "F", r.getAmount(), BigDecimal::add);
        if (!now.keySet().equals(next.keySet())) return false;
        for (Map.Entry<String, BigDecimal> e : now.entrySet()) if (e.getValue().compareTo(next.get(e.getKey())) != 0) return false;
        return true;
    }

    private static final java.util.regex.Pattern FEE_NOTE = java.util.regex.Pattern.compile("(?:^| / )振込手数料 ¥[0-9,]+$");

    /** 備考の末尾の「振込手数料 ¥N」（入金の記録が足す一言）を、新しい手数料に書き直す。人が書いた本文は残す */
    static String withFeeNote(String notes, BigDecimal fee) {
        String base = notes == null ? "" : FEE_NOTE.matcher(notes).replaceAll("");
        if (fee == null) return base.isBlank() ? null : base;
        String feeNote = String.format("振込手数料 ¥%,d", fee.longValueExact());
        return base.isBlank() ? feeNote : base + " / " + feeNote;
    }

    /** 結果を確かめた時点で届いていなかった請求の席に置く印（本物の hash は 64 桁の 16 進なので撞かない） */
    static final String SETTLED_HASH = "SETTLED";

    /**
     * 返事が届かなかった入金の請求が立ったかを確かめ、席を閉じる（Codex P1 #1552）。
     * 立っていれば {@code recorded=true}。届いていなければ印で席を取る＝後から遅れて着いた元の請求は断られ、
     * 「立ったか分からない」が残らない。元の請求が処理中なら主キーで終わるまで待ってから答える。
     * 画面はこの答えを得るまで買主の入金を押させず、次の入金は必ず新しい鍵で送る（同じ額・同じ日の 2 本目を 1 本目の再送と取り違えない）。
     */
    public Map<String, Object> settlePaymentRequest(String key, String by) {
        if (key == null || !REQUEST_KEY.matcher(key).matches()) throw new IllegalArgumentException("請求の鍵の形が違います");
        int claimed = jdbc.update("INSERT INTO sale_payment_requests (request_key, body_hash, created_at, created_by) "
                        + "VALUES (?, ?, ?, ?) ON CONFLICT (request_key) DO NOTHING",
                key, SETTLED_HASH, LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE), by);
        Map<String, Object> out = new LinkedHashMap<>();
        if (claimed == 1) {
            out.put("recorded", false);
        } else {
            Map<String, Object> row = jdbc.queryForMap(
                    "SELECT body_hash, payment_id FROM sale_payment_requests WHERE request_key=?", key);
            boolean recorded = !SETTLED_HASH.equals(row.get("body_hash")) && row.get("payment_id") != null;
            out.put("recorded", recorded);
            if (recorded) out.put("paymentId", ((Number) row.get("payment_id")).longValue());
        }
        log.info("売鉄記録の入金: 返事の無かった請求を確かめた recorded={} by={}", out.get("recorded"), by);
        return out;
    }

    private static final com.fasterxml.jackson.databind.ObjectMapper PAYMENT_JSON = new com.fasterxml.jackson.databind.ObjectMapper();
    private static final java.util.regex.Pattern REQUEST_KEY = java.util.regex.Pattern.compile("[A-Za-z0-9_-]{8,64}");

    /**
     * 請求の鍵の席を取る（1.0 11-11：標签 2 枚・通信の再送でも入金は 1 本）。席が取れたら null（＝これから入金する）。
     * 既に在れば 1 回目の結果を返す。同時に来た 2 本目は主キーで 1 本目の取引の終わりまで待ち、
     * 1 本目が commit していれば 0 行で戻ってここで結果を読む・巻き戻っていれば 2 本目が席を取る。
     */
    private Map<String, Object> claimPaymentRequest(String key, String hash, String by) {
        if (!REQUEST_KEY.matcher(key).matches()) throw new IllegalArgumentException("請求の鍵の形が違います");
        int claimed = jdbc.update("INSERT INTO sale_payment_requests (request_key, body_hash, created_at, created_by) "
                        + "VALUES (?, ?, ?, ?) ON CONFLICT (request_key) DO NOTHING",
                key, hash, LocalDateTime.now(com.scrapmetalrecycling.util.JstBusinessDate.ZONE), by);
        if (claimed == 1) return null;
        Map<String, Object> row = jdbc.queryForMap(
                "SELECT body_hash, result_json FROM sale_payment_requests WHERE request_key=?", key);
        if (SETTLED_HASH.equals(row.get("body_hash"))) {
            throw new IllegalStateException("この入金は、結果を確かめた時点で届いていなかったので記録していません。残を確かめてから入れ直してください");
        }
        if (!hash.equals(row.get("body_hash"))) {
            throw new IllegalStateException("同じ請求の鍵で中身が違います（直前の入金はもう記録されています）。残を確かめてから入れ直してください");
        }
        Object json = row.get("result_json");
        if (json == null) throw new IllegalStateException("同じ入金を処理しています。少し待って残を読み直してください");
        try {
            @SuppressWarnings("unchecked")
            Map<String, Object> first = PAYMENT_JSON.readValue(json.toString(), LinkedHashMap.class);
            log.info("売鉄記録の入金: 同じ請求の鍵の再送 → 1 回目を返す paymentId={} by={}", first.get("paymentId"), by);
            return first;
        } catch (com.fasterxml.jackson.core.JsonProcessingException e) {
            throw new IllegalStateException("入金の控えを読めませんでした", e);
        }
    }

    private static String paymentBodyHash(PaymentBody body, String method, List<Long> order) {
        String text = body.customerId() + "|" + order + "|" + body.amount().stripTrailingZeros().toPlainString() + "|"
                + body.paymentDate() + "|" + method + "|" + (body.notes() == null ? "" : body.notes())
                // 手数料で締めた請求は別物（無い請求の hash は今までと同じ）
                + (body.fee() == null || body.fee().signum() == 0 ? "" : "|fee=" + body.fee().stripTrailingZeros().toPlainString());
        try {
            byte[] d = java.security.MessageDigest.getInstance("SHA-256").digest(text.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(d);
        } catch (java.security.NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * 買主の締め日・支払日（{@code customers.sales_closing_day / sales_payment_day}）。両方入れるか両方空。31＝月末。
     * 入れたら、その買主の<b>帳簿の始まり以後</b>の売掛金で、まだ入金も請求書も無く、人が期日を変えていないものの
     * 入金予定日を条件から引き直す（作った時の「+30 日」のまま残さない）。
     */
    public Map<String, Object> putTerms(long customerId, Integer closingDay, Integer paymentDay, String by) {
        if ((closingDay == null) != (paymentDay == null)) {
            throw new IllegalArgumentException("締め日と支払日は両方入れるか、両方空にしてください");
        }
        if (closingDay != null && (closingDay < 1 || closingDay > 31 || paymentDay < 1 || paymentDay > 31)) {
            throw new IllegalArgumentException("締め日・支払日は 1〜31（31＝月末）で入れてください");
        }
        Customer c = customerMapper.selectById(customerId);
        if (c == null) throw new ResourceNotFoundException("顧客が見つかりません: " + customerId);
        // null に戻せるよう列を明示（updateById は null を SET 句から落とす）
        customerMapper.update(null, new UpdateWrapper<Customer>().eq("id", customerId)
                .set("sales_closing_day", closingDay).set("sales_payment_day", paymentDay)
                .set("updated_at", LocalDateTime.now()));

        int redrawn = 0;
        List<Map<String, Object>> open = new NamedParameterJdbcTemplate(jdbc).queryForList(
                "SELECT sh.id, sh.shipment_date, sh.total_incl_tax, sh.payment_due_date FROM shipments sh "
                + " WHERE sh.customer_id = :cid AND " + REDRAWABLE_SH,
                redrawableParams().addValue("cid", customerId));
        for (Map<String, Object> r : open) {
            LocalDate shipDate = ((java.sql.Timestamp) r.get("shipment_date")).toLocalDateTime().toLocalDate();
            LocalDate due = shipmentService.resolvePaymentDueDate(customerId, shipDate, (BigDecimal) r.get("total_incl_tax"));
            Object before = r.get("payment_due_date");
            if (due != null && (before == null || !due.toString().equals(before.toString()))) {
                // 読んだ後に人が期日を変えた・入金や請求書が付いた行は書かない（Codex P2 #1552）: 条件を UPDATE の中で確かめ直す。
                // READ COMMITTED の UPDATE は競合した行を最新版で判定し直すので、読んだ時の期日のままの行にしか書かない
                redrawn += jdbc.update("UPDATE shipments SET payment_due_date = ?, updated_at = ? WHERE id = ? "
                                + " AND payment_due_date IS NOT DISTINCT FROM CAST(? AS DATE) AND invoice_id IS NULL "
                                + " AND status IN ('confirmed','awaiting_payment') AND POSITION(? IN COALESCE(notes,'')) = 0 "
                                + " AND NOT EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.shipment_id = shipments.id)",
                        due, LocalDateTime.now(), ((Number) r.get("id")).longValue(), before, ShipmentService.DUE_DATE_CHANGED_STAMP);
            }
        }
        log.info("売鉄記録の支払条件: customerId={} 締め={} 支払={} 期日を引き直した売掛金={}件 by={}",
                customerId, closingDay, paymentDay, redrawn, by);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("closingDay", closingDay);
        out.put("paymentDay", paymentDay);
        out.put("redrawn", redrawn);
        return out;
    }

    /**
     * 条件を入れた時に入金予定日を引き直す売掛金（{@code sh}＝shipments・{@code :ledgerStart}・{@code :stamp}）。
     * 帳簿の始まり以後・入金も請求書も無い・人が期日を変えていない。{@link #putTerms} と一表の「引き直す件数」が同じ述語を読む
     * （UPDATE 側の確かめ直しは競合のための写しなので、ここを変えたら putTerms の UPDATE も揃える）。
     */
    static final String REDRAWABLE_SH =
            " sh.source = 'SLIP' AND sh.status IN ('confirmed','awaiting_payment') AND sh.invoice_id IS NULL "
            + " AND sh.shipment_date >= :ledgerStart AND POSITION(:stamp IN COALESCE(sh.notes,'')) = 0 "
            + " AND NOT EXISTS (SELECT 1 FROM payment_allocations pa WHERE pa.shipment_id = sh.id) ";

    private MapSqlParameterSource redrawableParams() {
        return new MapSqlParameterSource("ledgerStart", ledgerStart().atStartOfDay())
                .addValue("stamp", ShipmentService.DUE_DATE_CHANGED_STAMP);
    }

    /**
     * 支払条件を一表で揃える窓の母数（線主 11-20・第 4 便③）: 売り先の印がある・この 1 年に売った・条件が入っている、のどれか。
     * 統合で消えた顧客は出さない。最近売った順。売った伝票の口径は一覧と同じ（{@link #SHEET_SCOPE}）。
     */
    static final String BUYER_TERMS_SQL =
            "WITH sold AS ( SELECT s.customer_id AS cid, MAX(s.transaction_date) AS last_sale, COUNT(*) AS slips "
            + SHEET_SCOPE + " AND s.customer_id IS NOT NULL AND s.transaction_date >= :since GROUP BY s.customer_id ), "
            + "redraw AS ( SELECT sh.customer_id AS cid, COUNT(*) AS n, COALESCE(SUM(sh.total_incl_tax), 0) AS amt "
            + "  FROM shipments sh WHERE sh.customer_id IS NOT NULL AND " + REDRAWABLE_SH + " GROUP BY sh.customer_id ) "
            + "SELECT c.id, c.name, c.sales_closing_day, c.sales_payment_day, COALESCE(c.is_sales_partner, FALSE) AS partner, "
            + "       sold.last_sale, COALESCE(sold.slips, 0) AS slips, COALESCE(redraw.n, 0) AS redraw_n, COALESCE(redraw.amt, 0) AS redraw_amt "
            + "  FROM customers c LEFT JOIN sold ON sold.cid = c.id LEFT JOIN redraw ON redraw.cid = c.id "
            + " WHERE c.merged_into_customer_id IS NULL "
            + "   AND (c.is_sales_partner IS TRUE OR sold.cid IS NOT NULL OR c.sales_closing_day IS NOT NULL OR c.sales_payment_day IS NOT NULL) "
            + " ORDER BY sold.last_sale DESC NULLS LAST, c.id";

    /** 支払条件の一表: 買主ごとの締め・支払（未設定は null）・最後に売った日・この 1 年の伝票数・条件を入れると引き直す売掛金の件数と額 */
    @Transactional(readOnly = true)
    public Map<String, Object> buyerTerms() {
        MapSqlParameterSource p = redrawableParams()
                .addValue("epoch", epoch())
                .addValue("since", com.scrapmetalrecycling.util.JstBusinessDate.today().minusYears(1).atStartOfDay());
        List<Map<String, Object>> list = new ArrayList<>();
        for (Map<String, Object> r : new NamedParameterJdbcTemplate(jdbc).queryForList(BUYER_TERMS_SQL, p)) {
            Map<String, Object> b = new LinkedHashMap<>();
            b.put("customerId", ((Number) r.get("id")).longValue());
            b.put("customerName", r.get("name"));
            b.put("closingDay", r.get("sales_closing_day"));
            b.put("paymentDay", r.get("sales_payment_day"));
            b.put("salesPartner", Boolean.TRUE.equals(r.get("partner")));
            Object last = r.get("last_sale");
            b.put("lastSaleDate", last instanceof java.sql.Timestamp ts ? ts.toLocalDateTime().toLocalDate().toString() : null);
            b.put("saleSlips", ((Number) r.get("slips")).intValue());
            b.put("redrawCount", ((Number) r.get("redraw_n")).intValue());
            b.put("redrawTotal", r.get("redraw_amt"));
            list.add(b);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("buyers", list);
        return out;
    }
}
