package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.SaleCorrectionRequest;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.Kind;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.Row;
import com.scrapmetalrecycling.util.ExcelSaleLedgerJudge.SlipLine;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * Excel「売鉄記録」表の受け取り・照合・伝票への設定（裁定 307・契約 excel-sale-ledger-contract-v1）。
 *
 * <h2>流れ</h2>
 * <ol>
 *   <li>{@link #sync}: 行を版で保存する（1 取引）。並びずれ・日付会社品名の変化は「保留の版」にして受け入れない（§3）</li>
 *   <li>触れた組（日 × 買主）ごとに、<b>別の取引で</b> {@link #applyGroup} —— 1 組が 409 で失敗しても受け取りは巻き戻さない</li>
 *   <li>設定は検収訂正の入口 {@link SlipService#correctSaleRecord} だけを通す（金額・税・売掛金の門・監査はあちら）</li>
 * </ol>
 * Excel の数は帳簿へ直接は入らない。仕切書の合計は {@code sale_statements} へ「Excel（端末）」の名で入れるが、確定はしない。
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class ExcelSaleLedgerService {

    private final JdbcTemplate jdbc;
    private final PlatformTransactionManager txManager;
    private final SlipService slipService;
    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final SaleInspectionStore store;
    private final SalesInspectionService inspection;
    private final ObjectMapper objectMapper;

    // ========== 契約 §2 の形 ==========

    public record Scope(LocalDate from, LocalDate to) {}

    public record RowIn(String clientId, Integer excelRow, String date, String productName,
                        BigDecimal emptyWeight, BigDecimal grossWeight, BigDecimal weight, BigDecimal dustDeduction,
                        BigDecimal netWeight, BigDecimal unitPriceExTax, BigDecimal unitPriceInTax, BigDecimal amount,
                        String companyName, String plateNo, String alignment, Map<String, Object> rawText) {}

    public record SyncRequest(String snapshotId, String deviceId, String workbookId, String workbookName,
                              String workbookPath, String workbookIdWrittenAt, String sheetName, Scope scope, List<RowIn> rows) {}

    public record Rejected(String clientId, String reason) {}

    public record Review(String clientId, String reason) {}

    public record GroupOut(LocalDate date, String companyName, Long buyerId, String status) {}

    public record SyncResult(String snapshotId, Map<String, Integer> counts, List<Rejected> rejected,
                             List<GroupOut> groups, List<Review> review) {}

    private static Timestamp now() {
        return Timestamp.valueOf(LocalDateTime.now(JstBusinessDate.ZONE));
    }

    private TransactionTemplate tx(boolean requiresNew) {
        TransactionTemplate t = new TransactionTemplate(txManager);
        if (requiresNew) t.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
        return t;
    }

    private NamedParameterJdbcTemplate named() {
        return new NamedParameterJdbcTemplate(jdbc);
    }

    /** 変更記録に残す名前: Excel（端末・送った人）。sale_statements.updated_by の 64 字に収める */
    static String excelActor(String deviceId, String by) {
        String s = "Excel（" + (deviceId == null || deviceId.isBlank() ? "端末不明" : deviceId.trim())
                + (by == null || by.isBlank() ? "" : "・" + by) + "）";
        return s.length() > 64 ? s.substring(0, 63) + "）" : s;
    }

    // ========== 受け取り ==========

    public SyncResult sync(SyncRequest req, String by) {
        if (req == null || req.snapshotId() == null || req.snapshotId().isBlank()) {
            throw new IllegalArgumentException("snapshotId がありません");
        }
        if (req.workbookId() == null || req.workbookId().isBlank()) {
            throw new IllegalArgumentException("workbookId がありません（面板が文書属性に書いてから送ってください）");
        }
        SyncResult stored = storedResult(req.snapshotId());
        if (stored != null) return stored;

        String registeredPath = jdbc.query("SELECT workbook_path FROM excel_sale_workbooks WHERE workbook_id = ?",
                rs -> rs.next() ? rs.getString(1) : null, req.workbookId());
        String path = blankToNull(req.workbookPath());
        if (registeredPath != null && path != null && !registeredPath.equals(path)) {
            // 同じ GUID の別の場所 = 別名で保存した副本かもしれない（契約 §3・②実測）。何も処理せず人に聞く
            SyncResult r = new SyncResult(req.snapshotId(), zeroCounts(), List.of(), List.of(),
                    List.of(new Review(null, "WORKBOOK_COPY")));
            insertSnapshot(req, by, "PENDING_COPY", r);
            return r;
        }

        Processed p;
        try {
            // 受け取りと同じ取引で「仮の結果」（組なし）を書く。この後（伝票への設定・結果の書き直し）で落ちても、
            // 同じ snapshotId の再送はこの結果を返す（「処理しています」のまま詰まらない）。組は次の送信で設定し直される
            p = tx(false).execute(st -> {
                Processed q = process(req, by, true);
                jdbc.update("UPDATE excel_sale_snapshots SET result_json = ? WHERE snapshot_id = ?",
                        toJson(new SyncResult(req.snapshotId(), q.counts(), q.rejected(), List.of(), q.review())), req.snapshotId());
                return q;
            });
        } catch (DuplicateKeyException e) {
            // 同じ snapshotId が同時に 2 本来た: 先に入った方の結果を返す
            SyncResult again = storedResult(req.snapshotId());
            if (again != null) return again;
            throw new IllegalStateException("同じ送信を処理しています。少し待って送り直してください");
        }
        String actor = excelActor(req.deviceId(), by);
        for (GroupKey g : p.touched()) applyGroupSafely(g, actor, false);
        List<GroupOut> groups = new ArrayList<>();
        Map<GroupKey, GroupView> views = viewsOf(p.touched());
        for (GroupView v : views.values()) groups.add(new GroupOut(v.date, v.companyName, v.buyerId, v.status));
        SyncResult result = new SyncResult(req.snapshotId(), p.counts(), p.rejected(), groups, p.review());
        jdbc.update("UPDATE excel_sale_snapshots SET result_json = ? WHERE snapshot_id = ?", toJson(result), req.snapshotId());
        return result;
    }

    private SyncResult storedResult(String snapshotId) {
        String json = jdbc.query("SELECT result_json FROM excel_sale_snapshots WHERE snapshot_id = ?",
                rs -> rs.next() ? rs.getString(1) : null, snapshotId);
        if (json == null) return null;
        try {
            return objectMapper.readValue(json, SyncResult.class);
        } catch (Exception e) {
            throw new IllegalStateException("保存した結果が読めません: " + snapshotId, e);
        }
    }

    private void insertSnapshot(SyncRequest req, String by, String status, SyncResult result) {
        jdbc.update("INSERT INTO excel_sale_snapshots (snapshot_id, workbook_id, device_id, workbook_path, status, request_json, "
                        + "result_json, received_at, received_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                req.snapshotId(), req.workbookId(), req.deviceId(), blankToNull(req.workbookPath()), status, toJson(req),
                result == null ? null : toJson(result), now(), by);
    }

    private static Map<String, Integer> zeroCounts() {
        Map<String, Integer> c = new LinkedHashMap<>();
        for (String k : List.of("accepted", "unchanged", "changed", "added", "suspectDeleted", "ignoredBlank")) c.put(k, 0);
        return c;
    }

    record GroupKey(LocalDate date, String companyKey) {}

    record Processed(Map<String, Integer> counts, List<Rejected> rejected, List<Review> review, Set<GroupKey> touched) {}

    private static boolean isBlankRow(RowIn r) {
        return (r.productName() == null || r.productName().isBlank())
                && (r.companyName() == null || r.companyName().isBlank())
                && r.netWeight() == null && r.weight() == null && r.grossWeight() == null
                && r.unitPriceExTax() == null && r.unitPriceInTax() == null && r.amount() == null;
    }

    /** 行を版で保存する。呼ぶ側の取引の中で */
    Processed process(SyncRequest req, String by, boolean insertSnapshotRow) {
        if (insertSnapshotRow) insertSnapshot(req, by, "DONE", null);
        String path = blankToNull(req.workbookPath());
        jdbc.update("INSERT INTO excel_sale_workbooks (workbook_id, workbook_name, workbook_path, last_device_id, last_received_at, last_received_by) "
                        + "VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (workbook_id) DO UPDATE SET workbook_name = EXCLUDED.workbook_name, "
                        + "workbook_path = COALESCE(excel_sale_workbooks.workbook_path, EXCLUDED.workbook_path), "
                        + "last_device_id = EXCLUDED.last_device_id, last_received_at = EXCLUDED.last_received_at, last_received_by = EXCLUDED.last_received_by",
                req.workbookId(), req.workbookName(), path, req.deviceId(), now(), by);

        LocalDate start = inspection.ledgerStart();
        Map<String, Integer> counts = zeroCounts();
        List<Rejected> rejected = new ArrayList<>();
        List<Row> valid = new ArrayList<>();
        Map<String, RowIn> rawById = new HashMap<>();
        Set<String> seenIds = new HashSet<>();
        for (RowIn in : req.rows() == null ? List.<RowIn>of() : req.rows()) {
            if (in == null || isBlankRow(in)) { counts.merge("ignoredBlank", 1, Integer::sum); continue; }
            String id = blankToNull(in.clientId());
            if (id == null) { rejected.add(new Rejected(null, "NO_CLIENT_ID")); continue; }
            if (!seenIds.add(id)) { rejected.add(new Rejected(id, "DUPLICATE_CLIENT_ID")); continue; }
            LocalDate d;
            try {
                d = in.date() == null ? null : LocalDate.parse(in.date().trim().substring(0, Math.min(10, in.date().trim().length())));
            } catch (DateTimeParseException | StringIndexOutOfBoundsException e) {
                d = null;
            }
            if (d == null) { rejected.add(new Rejected(id, "DATE_UNREADABLE")); continue; }
            if (d.isBefore(start)) { rejected.add(new Rejected(id, "OUT_OF_RANGE")); continue; }
            valid.add(new Row(id, in.excelRow(), d, trim(in.productName()), in.emptyWeight(), in.grossWeight(), in.weight(),
                    in.dustDeduction(), in.netWeight(), in.unitPriceExTax(), in.unitPriceInTax(), in.amount(),
                    trim(in.companyName()), trim(in.plateNo())).asStored());
            rawById.put(id, in);
        }

        Map<String, Head> heads = heads(req.workbookId());
        Map<String, Row> accepted = new HashMap<>();
        Map<String, Row> pendingRows = new HashMap<>();
        Map<String, Row> versions = rowsOf(req.workbookId(), heads);
        for (Head h : heads.values()) {
            if (h.acceptedVersion != null) accepted.put(h.clientId, versions.get(h.clientId + "#" + h.acceptedVersion));
            if (h.pendingVersion != null) pendingRows.put(h.clientId, versions.get(h.clientId + "#" + h.pendingVersion));
        }
        accepted.values().removeIf(Objects::isNull);
        Map<String, Kind> kinds = new LinkedHashMap<>(ExcelSaleLedgerJudge.classify(valid, accepted));

        // 同じ組（受け入れ済みの日 × 会社）に並びずれが 1 行でもあれば、その組の「修正」も受け入れない（§3 保守の辺）
        Set<String> mismatchGroups = new HashSet<>();
        for (Row r : valid) {
            if (kinds.get(r.clientId()) == Kind.CONTENT_MISMATCH) mismatchGroups.add(groupIdentity(accepted.get(r.clientId())));
        }
        for (Row r : valid) {
            if (kinds.get(r.clientId()) == Kind.CHANGED && mismatchGroups.contains(groupIdentity(accepted.get(r.clientId())))) {
                kinds.put(r.clientId(), Kind.CONTENT_MISMATCH);
            }
        }

        List<Review> review = new ArrayList<>();
        Set<GroupKey> touched = new LinkedHashSet<>();
        for (Row r : valid) {
            Kind k = kinds.get(r.clientId());
            Head h = heads.get(r.clientId());
            counts.merge("accepted", 1, Integer::sum);
            Row old = accepted.get(r.clientId());
            if (old != null) touched.add(new GroupKey(old.date(), ExcelSaleLedgerJudge.key(old.companyName())));
            touched.add(new GroupKey(r.date(), ExcelSaleLedgerJudge.key(r.companyName())));
            switch (k) {
                case UNCHANGED -> {
                    counts.merge("unchanged", 1, Integer::sum);
                    // 人が「この本の行は数えない」とした写しは、同じ中身で送られ続ける限り戻さない（中身が変われば ACTIVE へ戻る）
                    if ("IGNORED_COPY".equals(h.state) && h.pendingVersion == null) continue;
                    if (h.pendingVersion != null || !"ACTIVE".equals(h.state)) {
                        jdbc.update("UPDATE excel_sale_row_heads SET pending_version = NULL, pending_reason = NULL, state = 'ACTIVE', "
                                + "updated_at = ?, updated_by = ? WHERE workbook_id = ? AND client_id = ?", now(), by, req.workbookId(), r.clientId());
                    }
                }
                case ADDED, CHANGED -> {
                    counts.merge(k == Kind.ADDED ? "added" : "changed", 1, Integer::sum);
                    if (k == Kind.CHANGED) review.add(new Review(r.clientId(), "CHANGED"));
                    int v = insertVersion(req, r, rawById.get(r.clientId()), h);
                    jdbc.update("INSERT INTO excel_sale_row_heads (workbook_id, client_id, accepted_version, pending_version, pending_reason, state, "
                                    + "row_date, updated_at, updated_by) VALUES (?, ?, ?, NULL, NULL, 'ACTIVE', ?, ?, ?) "
                                    + "ON CONFLICT (workbook_id, client_id) DO UPDATE SET accepted_version = EXCLUDED.accepted_version, "
                                    + "pending_version = NULL, pending_reason = NULL, state = 'ACTIVE', row_date = EXCLUDED.row_date, "
                                    + "updated_at = EXCLUDED.updated_at, updated_by = EXCLUDED.updated_by",
                            req.workbookId(), r.clientId(), v, java.sql.Date.valueOf(r.date()), now(), by);
                }
                case CONTENT_MISMATCH, IDENTITY_CHANGED -> {
                    counts.merge("changed", 1, Integer::sum);
                    review.add(new Review(r.clientId(), k.name()));
                    Row pend = pendingRows.get(r.clientId());
                    if (pend != null && ExcelSaleLedgerJudge.hash(pend).equals(ExcelSaleLedgerJudge.hash(r))) {
                        if (!k.name().equals(h.pendingReason)) {
                            jdbc.update("UPDATE excel_sale_row_heads SET pending_reason = ? WHERE workbook_id = ? AND client_id = ?",
                                    k.name(), req.workbookId(), r.clientId());
                        }
                        continue;
                    }
                    int v = insertVersion(req, r, rawById.get(r.clientId()), h);
                    jdbc.update("UPDATE excel_sale_row_heads SET pending_version = ?, pending_reason = ?, updated_at = ?, updated_by = ? "
                            + "WHERE workbook_id = ? AND client_id = ?", v, k.name(), now(), by, req.workbookId(), r.clientId());
                }
            }
        }

        // 範囲の中で、前に送られた clientId が今回無い → 疑似削除（消さない・人が決める）
        if (req.scope() != null && req.scope().from() != null && req.scope().to() != null) {
            LocalDate from = req.scope().from().isBefore(start) ? start : req.scope().from();
            for (Head h : heads.values()) {
                if (!"ACTIVE".equals(h.state) || seenIds.contains(h.clientId) || h.rowDate == null) continue;
                if (h.rowDate.isBefore(from) || h.rowDate.isAfter(req.scope().to())) continue;
                jdbc.update("UPDATE excel_sale_row_heads SET state = 'SUSPECT_DELETED', updated_at = ?, updated_by = ? "
                        + "WHERE workbook_id = ? AND client_id = ?", now(), by, req.workbookId(), h.clientId);
                counts.merge("suspectDeleted", 1, Integer::sum);
                Row old = accepted.get(h.clientId);
                if (old != null) touched.add(new GroupKey(old.date(), ExcelSaleLedgerJudge.key(old.companyName())));
            }
        }
        return new Processed(counts, rejected, review, touched);
    }

    private static String groupIdentity(Row r) {
        return r == null ? "∅" : r.date() + "|" + ExcelSaleLedgerJudge.key(r.companyName());
    }

    private int insertVersion(SyncRequest req, Row r, RowIn raw, Head h) {
        Integer max = jdbc.queryForObject("SELECT COALESCE(MAX(version), 0) FROM excel_sale_rows WHERE workbook_id = ? AND client_id = ?",
                Integer.class, req.workbookId(), r.clientId());
        int v = (max == null ? 0 : max) + 1;
        jdbc.update("INSERT INTO excel_sale_rows (workbook_id, client_id, version, content_hash, excel_row, row_date, company_name, product_name, "
                        + "empty_weight, gross_weight, weight, dust_deduction, net_weight, unit_price_ex_tax, unit_price_in_tax, amount, plate_no, "
                        + "raw_text, snapshot_id, received_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                req.workbookId(), r.clientId(), v, ExcelSaleLedgerJudge.hash(r), r.excelRow(), java.sql.Date.valueOf(r.date()),
                r.companyName(), r.productName(), r.emptyWeight(), r.grossWeight(), r.weight(), r.dustDeduction(), r.netWeight(),
                r.unitPriceExTax(), r.unitPriceInTax(), r.amount(), r.plateNo(),
                raw == null || raw.rawText() == null || raw.rawText().isEmpty() ? null : toJson(raw.rawText()),
                req.snapshotId(), now());
        return v;
    }

    // ========== 行の読み出し ==========

    record Head(String workbookId, String clientId, Integer acceptedVersion, Integer pendingVersion, String pendingReason,
                String state, LocalDate rowDate) {}

    private Map<String, Head> heads(String workbookId) {
        Map<String, Head> out = new LinkedHashMap<>();
        jdbc.query("SELECT workbook_id, client_id, accepted_version, pending_version, pending_reason, state, row_date "
                + "FROM excel_sale_row_heads WHERE workbook_id = ?", rs -> {
            Head h = headOf(rs);
            out.put(h.clientId, h);
        }, workbookId);
        return out;
    }

    private static Head headOf(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Head(rs.getString(1), rs.getString(2), (Integer) rs.getObject(3), (Integer) rs.getObject(4),
                rs.getString(5), rs.getString(6), rs.getDate(7) == null ? null : rs.getDate(7).toLocalDate());
    }

    private static final String ROW_COLS = "client_id, version, excel_row, row_date, product_name, empty_weight, gross_weight, weight, "
            + "dust_deduction, net_weight, unit_price_ex_tax, unit_price_in_tax, amount, company_name, plate_no";

    private static Row rowOf(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Row(rs.getString("client_id"), (Integer) rs.getObject("excel_row"),
                rs.getDate("row_date") == null ? null : rs.getDate("row_date").toLocalDate(), rs.getString("product_name"),
                rs.getBigDecimal("empty_weight"), rs.getBigDecimal("gross_weight"), rs.getBigDecimal("weight"),
                rs.getBigDecimal("dust_deduction"), rs.getBigDecimal("net_weight"), rs.getBigDecimal("unit_price_ex_tax"),
                rs.getBigDecimal("unit_price_in_tax"), rs.getBigDecimal("amount"), rs.getString("company_name"), rs.getString("plate_no"));
    }

    /** 受け入れ済み・保留の版だけ（鍵は clientId#version） */
    private Map<String, Row> rowsOf(String workbookId, Map<String, Head> heads) {
        Map<String, Row> out = new HashMap<>();
        if (heads.isEmpty()) return out;
        jdbc.query("SELECT r." + ROW_COLS.replace(", ", ", r.") + " FROM excel_sale_rows r JOIN excel_sale_row_heads h "
                        + "ON h.workbook_id = r.workbook_id AND h.client_id = r.client_id "
                        + "AND (r.version = h.accepted_version OR r.version = h.pending_version) WHERE r.workbook_id = ?",
                rs -> { out.put(rs.getString("client_id") + "#" + rs.getInt("version"), rowOf(rs)); }, workbookId);
        return out;
    }

    // ========== 組の見え方（画面と応答で同じ） ==========

    /** 組の 1 行（Excel の行）。画面へそのまま出す */
    public record RowView(String workbookId, String clientId, int version, Integer excelRow, String productName,
                          BigDecimal netWeight, BigDecimal unitPriceExTax, BigDecimal amount, boolean amountHandEdited,
                          String state, String pendingReason, Row pending, boolean duplicate) {}

    public static final class GroupView {
        public LocalDate date;
        public String companyName;
        public String companyKey;
        public Long buyerId;
        public String buyerName;
        public String status;
        /** 自動で設定しなかった理由（設定できる・設定済みなら null） */
        public String blockedReason;
        /** 人が選ぶもの（要確認の数に入る）: BUYER_UNKNOWN / REVIEW / SUSPECT_DELETED / DUPLICATE / HAND_DIFF */
        public List<String> needs = new ArrayList<>();
        public BigDecimal excelNetTotal;
        public BigDecimal slipNetTotal;
        public BigDecimal weightDiffKg;
        public int unknownWeightRows;
        public int amountDiffRows;
        public List<String> excelOnly = List.of();
        public List<String> systemOnly = List.of();
        public List<RowView> rows = new ArrayList<>();
        public List<Long> slipIds = new ArrayList<>();
        public LocalDateTime appliedAt;
        public String appliedBy;
        public String appliedKind;
        @com.fasterxml.jackson.annotation.JsonIgnore
        List<Row> liveRows = new ArrayList<>();
        @com.fasterxml.jackson.annotation.JsonIgnore
        ExcelSaleLedgerJudge.Comparison comparison;
        @com.fasterxml.jackson.annotation.JsonIgnore
        Map<String, Integer> versionByClient = new HashMap<>();
        /** 組に入った Excel の会社名の照合キー全部（2 つの Excel 名が同じ買主に結ばれた組は複数） */
        @com.fasterxml.jackson.annotation.JsonIgnore
        Set<String> companyKeys = new LinkedHashSet<>();
        /** 判断に使った伝票（版つき）。設定はこの版に対して行い、判断の後に人が直していたら 409 で止まる */
        @com.fasterxml.jackson.annotation.JsonIgnore
        List<SlipInfo> slips = List.of();
    }

    record GroupBucket(LocalDate date, String key) {}

    /** 期間 [from, toExclusive) の組。買主が分かる組は日 × 買主でまとめる（2 つの Excel 名が同じ買主に結ばれていても 1 組） */
    public List<GroupView> views(LocalDate from, LocalDate toExclusive) {
        List<HeadRow> hrs = new ArrayList<>();
        named().query("SELECT h.workbook_id, h.client_id, h.accepted_version, h.pending_version, h.pending_reason, h.state, h.row_date, "
                        + "a." + ROW_COLS.replace(", ", ", a.") + ", p.net_weight AS p_net, p.product_name AS p_product, p.row_date AS p_date, "
                        + "p.company_name AS p_company, p.unit_price_ex_tax AS p_price "
                        + "FROM excel_sale_row_heads h "
                        + "JOIN excel_sale_rows a ON a.workbook_id = h.workbook_id AND a.client_id = h.client_id AND a.version = h.accepted_version "
                        + "LEFT JOIN excel_sale_rows p ON p.workbook_id = h.workbook_id AND p.client_id = h.client_id AND p.version = h.pending_version "
                        + "WHERE h.state IN ('ACTIVE', 'SUSPECT_DELETED') AND h.row_date >= :from AND h.row_date < :to",
                new MapSqlParameterSource().addValue("from", java.sql.Date.valueOf(from)).addValue("to", java.sql.Date.valueOf(toExclusive)),
                rs -> {
                    Head h = headOf(rs);
                    Row a = rowOf(rs);
                    Row p = h.pendingVersion == null ? null : new Row(h.clientId, null,
                            rs.getDate("p_date") == null ? null : rs.getDate("p_date").toLocalDate(), rs.getString("p_product"),
                            null, null, null, null, rs.getBigDecimal("p_net"), rs.getBigDecimal("p_price"), null, null,
                            rs.getString("p_company"), null);
                    hrs.add(new HeadRow(h, a, p));
                });
        Map<String, Long> aliases = aliases();
        Map<GroupBucket, GroupView> groups = new LinkedHashMap<>();
        for (HeadRow hr : hrs) {
            String key = ExcelSaleLedgerJudge.key(hr.row.companyName());
            Long buyer = aliases.get(key);
            GroupBucket b = new GroupBucket(hr.row.date(), buyer != null ? "b:" + buyer : "n:" + key);
            GroupView g = groups.computeIfAbsent(b, k -> {
                GroupView v = new GroupView();
                v.date = hr.row.date();
                v.companyName = hr.row.companyName();
                v.companyKey = key;
                v.buyerId = buyer;
                return v;
            });
            g.companyKeys.add(key);
            boolean live = "ACTIVE".equals(hr.head.state);
            g.rows.add(new RowView(hr.head.workbookId, hr.head.clientId, hr.head.acceptedVersion, hr.row.excelRow(), hr.row.productName(),
                    hr.row.netWeight(), hr.row.unitPriceExTax(), hr.row.amount(), ExcelSaleLedgerJudge.isAmountHandEdited(hr.row),
                    hr.head.state, hr.head.pendingReason, hr.pending, false));
            if (live) {
                g.liveRows.add(hr.row);
                g.versionByClient.put(hr.head.workbookId + "/" + hr.head.clientId, hr.head.acceptedVersion);
            }
        }
        finish(new ArrayList<>(groups.values()));
        List<GroupView> out = new ArrayList<>(groups.values());
        out.sort(Comparator.comparing((GroupView v) -> v.date).reversed().thenComparing(v -> v.companyName == null ? "" : v.companyName));
        return out;
    }

    record HeadRow(Head head, Row row, Row pending) {}

    private Map<String, Long> aliases() {
        Map<String, Long> out = new HashMap<>();
        jdbc.query("SELECT a.match_key, a.customer_id FROM excel_buyer_aliases a JOIN customers c ON c.id = a.customer_id "
                + "WHERE c.merged_into_customer_id IS NULL", rs -> { out.put(rs.getString(1), rs.getLong(2)); });
        return out;
    }

    /** 伝票の側（その日のその買主の売り伝票）を読み、状態と理由を決める */
    private void finish(List<GroupView> groups) {
        if (groups.isEmpty()) return;
        Set<Long> buyers = new HashSet<>();
        LocalDate min = null, max = null;
        for (GroupView g : groups) {
            if (g.buyerId != null) buyers.add(g.buyerId);
            if (min == null || g.date.isBefore(min)) min = g.date;
            if (max == null || g.date.isAfter(max)) max = g.date;
        }
        Map<String, List<SlipInfo>> slipsByGroup = slipsOf(buyers, min, max.plusDays(1));
        Map<Long, String> names = buyerNames(buyers);
        for (GroupView g : groups) {
            if (g.buyerId != null) g.buyerName = names.get(g.buyerId);
            // 2 つの本から同じ日・同じ会社・同じ品名 → 疑似重複（両方とも合計に入れない）
            Map<String, Set<String>> books = new HashMap<>();
            for (RowView r : g.rows) {
                if (!"ACTIVE".equals(r.state())) continue;
                books.computeIfAbsent(ExcelSaleLedgerJudge.key(r.productName()), k -> new HashSet<>()).add(r.workbookId());
            }
            Set<String> dupProducts = new HashSet<>();
            books.forEach((p, wbs) -> { if (wbs.size() > 1) dupProducts.add(p); });
            if (!dupProducts.isEmpty()) {
                g.rows.replaceAll(r -> dupProducts.contains(ExcelSaleLedgerJudge.key(r.productName())) && "ACTIVE".equals(r.state())
                        ? new RowView(r.workbookId(), r.clientId(), r.version(), r.excelRow(), r.productName(), r.netWeight(),
                        r.unitPriceExTax(), r.amount(), r.amountHandEdited(), r.state(), r.pendingReason(), r.pending(), true)
                        : r);
                g.liveRows.removeIf(r -> dupProducts.contains(ExcelSaleLedgerJudge.key(r.productName())));
                g.needs.add("DUPLICATE");
            }
            if (g.rows.stream().anyMatch(r -> r.pendingReason() != null)) g.needs.add("REVIEW");
            if (g.rows.stream().anyMatch(r -> "SUSPECT_DELETED".equals(r.state()))) g.needs.add("SUSPECT_DELETED");

            List<SlipInfo> slips = g.buyerId == null ? List.of() : slipsByGroup.getOrDefault(g.date + "|" + g.buyerId, List.of());
            List<SlipLine> lines = new ArrayList<>();
            g.slips = slips;
            for (SlipInfo s : slips) { g.slipIds.add(s.id); lines.addAll(s.lines); }
            ExcelSaleLedgerJudge.Comparison c = ExcelSaleLedgerJudge.compare(g.liveRows, lines);
            g.comparison = c;
            g.excelNetTotal = c.excelNetTotal();
            g.slipNetTotal = c.slipNetTotal();
            g.weightDiffKg = c.weightDiffKg();
            g.unknownWeightRows = c.unknownWeightRows();
            g.amountDiffRows = c.amountDiffRows();
            g.excelOnly = c.excelOnly();
            g.systemOnly = c.systemOnly();
            if (g.buyerId == null) {
                g.status = "BUYER_UNKNOWN";
                g.needs.add(0, "BUYER_UNKNOWN");
            } else if (g.needs.contains("DUPLICATE") || g.needs.contains("SUSPECT_DELETED") || g.needs.contains("REVIEW")) {
                g.status = "SUSPECT";
            } else {
                g.status = c.status();
            }
            g.blockedReason = blockedReason(g, slips, c);
            if ("HAND_DIFF".equals(g.blockedReason)) g.needs.add("HAND_DIFF");
            ApplyRecord last = slips.isEmpty() ? null : lastApplyOf(slips);
            if (last != null) { g.appliedAt = last.at; g.appliedBy = last.by; g.appliedKind = last.kind; }
        }
    }

    /** 設定できない理由（設定できる＝null）。順は画面で先に見せたい順 */
    private String blockedReason(GroupView g, List<SlipInfo> slips, ExcelSaleLedgerJudge.Comparison c) {
        if (g.buyerId == null) return "BUYER_UNKNOWN";
        if (g.needs.contains("REVIEW")) return "REVIEW";
        if (g.needs.contains("SUSPECT_DELETED") || g.needs.contains("DUPLICATE")) return "SUSPECT";
        if (slips.isEmpty()) return "NO_SLIP";
        if (!c.excelOnly().isEmpty() || !c.systemOnly().isEmpty()) return "PRODUCT_MISMATCH";
        if (c.ambiguous()) return "SAME_PRODUCT_ROWS";
        if (g.liveRows.stream().anyMatch(r -> r.netWeight() == null || r.unitPriceExTax() == null)) return "UNREADABLE";
        if (slips.stream().anyMatch(s -> s.paid)) return "PAID_LOCKED";
        if (slips.stream().anyMatch(s -> s.checked)) return "CHECKED_LOCKED";
        if (slips.stream().anyMatch(s -> s.otherLock)) return "OTHER_LOCKED";
        if (slips.stream().anyMatch(s -> s.lines.stream().anyMatch(l -> l.splitOf() > 0))) return "SPLIT_LINES";
        boolean differs = false;
        for (SlipInfo s : slips) {
            if (!differs(s, c)) continue;
            differs = true;
            String hand = handState(s, versionsFor(s, c, g));
            if ("KEPT_MANUAL".equals(hand)) return "KEPT_MANUAL";
            if ("HAND_DIFF".equals(hand)) return "HAND_DIFF";
        }
        return null;
    }

    private static boolean differs(SlipInfo s, ExcelSaleLedgerJudge.Comparison c) {
        for (ExcelSaleLedgerJudge.Pair p : c.pairs()) {
            if (p.line().slipId() != s.id) continue;
            if (!"EXCL".equals(p.line().priceTaxMode())) return true;
            if (p.line().netWeight() == null || p.line().netWeight().compareTo(p.row().netWeight()) != 0) return true;
            if (p.line().unitPrice() == null || p.line().unitPrice().compareTo(p.row().unitPriceExTax()) != 0) return true;
        }
        return false;
    }

    private static TreeMap<String, Integer> versionsFor(SlipInfo s, ExcelSaleLedgerJudge.Comparison c, GroupView g) {
        TreeMap<String, Integer> out = new TreeMap<>();
        for (ExcelSaleLedgerJudge.Pair p : c.pairs()) {
            if (p.line().slipId() != s.id) continue;
            g.versionByClient.forEach((k, v) -> { if (k.endsWith("/" + p.row().clientId())) out.put(k, v); });
        }
        return out;
    }

    /**
     * 人が触ったか: 前回 Excel を設定した後に伝票の版が進んでいる／一度も設定していないのに当社の計量の写しがある（人が先に合わせた）。
     * 「手入力のまま」を選んだ版と同じ Excel の版なら KEPT_MANUAL（聞き直さない）
     */
    private String handState(SlipInfo s, TreeMap<String, Integer> versions) {
        ApplyRecord last = lastApply(s.id);
        if (last == null) return store.baselines(List.of(s.id)).isEmpty() ? null : "HAND_DIFF";
        if ("KEEP_MANUAL".equals(last.kind)) return last.versions.equals(versions) ? "KEPT_MANUAL" : "HAND_DIFF";
        return last.slipVersionAfter == s.version ? null : "HAND_DIFF";
    }

    record ApplyRecord(String kind, TreeMap<String, Integer> versions, int slipVersionAfter, LocalDateTime at, String by) {}

    private ApplyRecord lastApply(long slipId) {
        return jdbc.query("SELECT kind, versions_json, slip_version_after, applied_at, applied_by FROM excel_sale_applies "
                + "WHERE slip_id = ? ORDER BY id DESC LIMIT 1", rs -> {
            if (!rs.next()) return null;
            try {
                TreeMap<String, Integer> v = objectMapper.readValue(rs.getString(2), new TypeReference<TreeMap<String, Integer>>() {});
                return new ApplyRecord(rs.getString(1), v, rs.getInt(3), rs.getTimestamp(4).toLocalDateTime(), rs.getString(5));
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        }, slipId);
    }

    private ApplyRecord lastApplyOf(List<SlipInfo> slips) {
        ApplyRecord best = null;
        for (SlipInfo s : slips) {
            ApplyRecord r = lastApply(s.id);
            if (r != null && (best == null || r.at.isAfter(best.at))) best = r;
        }
        return best;
    }

    static final class SlipInfo {
        long id;
        int version;
        boolean paid;
        boolean checked;
        boolean otherLock;
        BigDecimal taxRate;
        List<SlipLine> lines = new ArrayList<>();
    }

    private Map<String, List<SlipInfo>> slipsOf(Set<Long> buyers, LocalDate from, LocalDate toExclusive) {
        Map<String, List<SlipInfo>> out = new HashMap<>();
        if (buyers.isEmpty()) return out;
        Map<Long, SlipInfo> byId = new LinkedHashMap<>();
        Map<Long, String> groupOf = new HashMap<>();
        named().query(SalesInspectionService.SHEET_COLUMNS
                        + " FROM slips s WHERE COALESCE(s.slip_type,'PURCHASE') = 'SALE' AND COALESCE(s.status,'SAVED') <> 'VOID' "
                        + " AND " + com.scrapmetalrecycling.util.SlipTestScope.NOT_TEST_S
                        + " AND s.customer_id IN (:buyers) AND s.transaction_date >= :from AND s.transaction_date < :to ORDER BY s.slip_no",
                new MapSqlParameterSource().addValue("buyers", buyers)
                        .addValue("from", from.atStartOfDay()).addValue("to", toExclusive.atStartOfDay()),
                rs -> {
                    SlipInfo s = new SlipInfo();
                    s.id = rs.getLong("id");
                    s.version = rs.getInt("version");
                    BigDecimal received = rs.getBigDecimal("received");
                    s.paid = rs.getBoolean("invoiced") || (received != null && received.signum() > 0);
                    s.otherLock = "LEDGER_CONFIRMED".equals(rs.getString("status")) || rs.getObject("tax_rate") == null;
                    s.taxRate = rs.getBigDecimal("tax_rate");
                    byId.put(s.id, s);
                    groupOf.put(s.id, rs.getTimestamp("transaction_date").toLocalDateTime().toLocalDate() + "|" + rs.getLong("customer_id"));
                });
        if (byId.isEmpty()) return out;
        Map<Long, SaleInspectionStore.Check> checks = store.checks(byId.keySet());
        for (SlipItem it : slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                .in(SlipItem::getSlipId, byId.keySet()).orderByAsc(SlipItem::getSlipId).orderByAsc(SlipItem::getLineNo))) {
            SlipInfo s = byId.get(it.getSlipId());
            s.lines.add(new SlipLine(s.id, it.getId(), it.getProductName(), it.getNetWeight(), it.getUnitPrice(),
                    it.getPriceTaxMode(), it.getSplitOfLineNo() == null ? 0 : it.getSplitOfLineNo()));
        }
        for (SlipInfo s : byId.values()) {
            s.checked = checks.containsKey(s.id);
            out.computeIfAbsent(groupOf.get(s.id), k -> new ArrayList<>()).add(s);
        }
        return out;
    }

    private Map<Long, String> buyerNames(Set<Long> ids) {
        Map<Long, String> out = new HashMap<>();
        if (ids.isEmpty()) return out;
        named().query("SELECT id, name FROM customers WHERE id IN (:ids)", new MapSqlParameterSource("ids", ids),
                rs -> { out.put(rs.getLong(1), rs.getString(2)); });
        return out;
    }

    private Map<GroupKey, GroupView> viewsOf(Set<GroupKey> keys) {
        Map<GroupKey, GroupView> out = new LinkedHashMap<>();
        if (keys.isEmpty()) return out;
        LocalDate min = keys.stream().map(GroupKey::date).min(LocalDate::compareTo).orElseThrow();
        LocalDate max = keys.stream().map(GroupKey::date).max(LocalDate::compareTo).orElseThrow();
        for (GroupView v : views(min, max.plusDays(1))) {
            // 合流した組（別名 2 つ → 同じ買主）は、どちらの会社名のキーでも引ける
            for (String ck : v.companyKeys) {
                GroupKey k = new GroupKey(v.date, ck);
                if (keys.contains(k)) out.put(k, v);
            }
        }
        return out;
    }

    // ========== 伝票へ設定する ==========

    private void applyGroupSafely(GroupKey key, String actor, boolean force) {
        try {
            tx(true).executeWithoutResult(st -> applyGroup(key, actor, force));
        } catch (RuntimeException e) {
            // 1 組の失敗（ほかの画面と同時に直した 409 等）で受け取り全体を落とさない。組は「設定していない」のまま画面に出る
            log.warn("Excel 売鉄記録: 組 {} を伝票へ設定できませんでした: {}", key, e.getMessage());
        }
    }

    /**
     * 組の Excel の版を伝票へ設定する（契約 §6）。設定できない組は何もしない（理由は画面が {@link GroupView#blockedReason} で言う）。
     * @param force 「Excel の数にする」を人が選んだ: 人の手入力より Excel を採る（ほかの条件は全部同じ）
     */
    void applyGroup(GroupKey key, String actor, boolean force) {
        applyView(viewsOf(Set.of(key)).get(key), actor, force);
    }

    /** {@link #applyGroup} の本体。判断に使った組（g）の伝票の版で設定する（テストからは古い組を渡して競合を再現する） */
    public void applyView(GroupView g, String actor, boolean force) {
        if (g == null || g.buyerId == null) return;
        // 手入力の判断（blockedReason）と同じ読みの伝票・版を使う。読み直すと、その間に入った人の訂正を上書きしてしまう
        List<SlipInfo> slips = g.slips;
        String reason = g.blockedReason;
        if (force && ("HAND_DIFF".equals(reason) || "KEPT_MANUAL".equals(reason))) reason = null;
        if (reason != null) return;
        ExcelSaleLedgerJudge.Comparison c = g.comparison;
        for (SlipInfo s : slips) {
            TreeMap<String, Integer> versions = versionsFor(s, c, g);
            if (!differs(s, c)) {
                ApplyRecord last = lastApply(s.id);
                if (last == null || !last.versions.equals(versions) || last.slipVersionAfter != s.version) {
                    recordApply(s.id, "ALREADY_EQUAL", versions, s.version, actor);
                }
                continue;
            }
            SaleCorrectionRequest req = new SaleCorrectionRequest();
            req.setVersion(s.version);
            List<SaleCorrectionRequest.Line> lines = new ArrayList<>();
            Map<Long, Row> rowByItem = new HashMap<>();
            for (ExcelSaleLedgerJudge.Pair p : c.pairs()) if (p.line().slipId() == s.id) rowByItem.put(p.line().itemId(), p.row());
            for (SlipItem it : slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                    .eq(SlipItem::getSlipId, s.id).orderByAsc(SlipItem::getLineNo))) {
                lines.add(lineOf(it, rowByItem.get(it.getId())));
            }
            req.setItems(lines);
            slipService.correctSaleRecord(s.id, req, actor);
            Slip after = slipMapper.selectById(s.id);
            recordApply(s.id, "APPLIED", versions, after.getVersion(), actor);
        }
        fillStatement(g, slips, actor);
    }

    /** 伝票の 1 行を訂正の形へ。Excel と対になった行は正味と税抜単価を Excel の版へ「設定」する（足さない） */
    static SaleCorrectionRequest.Line lineOf(SlipItem it, Row excel) {
        SaleCorrectionRequest.Line l = new SaleCorrectionRequest.Line();
        l.setItemId(it.getId());
        l.setProductId(it.getProductId());
        l.setProductName(it.getProductName());
        if (excel == null) {
            l.setGrossWeight(it.getGrossWeight());
            l.setEmptyWeight(it.getEmptyWeight());
            l.setDustRate(it.getDustRate());
            l.setOwnDeduction(it.getWeightDeduction());
            l.setUnitPrice(it.getUnitPrice());
            l.setPriceTaxMode(it.getPriceTaxMode());
        } else {
            // 買主の仕切書は正味だけを持つ。当社の計量（総重量・空車）は初回訂正の写し（sale_record_baselines）に残る
            l.setGrossWeight(excel.netWeight());
            l.setEmptyWeight(BigDecimal.ZERO);
            l.setDustRate(BigDecimal.ZERO);
            l.setOwnDeduction(BigDecimal.ZERO);
            l.setUnitPrice(excel.unitPriceExTax());
            l.setPriceTaxMode("EXCL");
        }
        return l;
    }

    private void recordApply(long slipId, String kind, TreeMap<String, Integer> versions, int slipVersionAfter, String actor) {
        jdbc.update("INSERT INTO excel_sale_applies (slip_id, kind, versions_json, slip_version_after, applied_at, applied_by) "
                + "VALUES (?, ?, ?, ?, ?, ?)", slipId, kind, toJson(versions), slipVersionAfter, now(), actor);
    }

    /** 仕切書の合計を Excel から（人が打った合計は上書きしない・確定はしない） */
    private void fillStatement(GroupView g, List<SlipInfo> slips, String actor) {
        if (slips.isEmpty()) return;
        BigDecimal total = ExcelSaleLedgerJudge.statementTotal(g.liveRows, slips.get(0).taxRate);
        if (total == null) return;
        String current = jdbc.query("SELECT updated_by FROM sale_statements WHERE transaction_date = ? AND customer_id = ?",
                rs -> rs.next() ? Optional.ofNullable(rs.getString(1)).orElse("") : null, java.sql.Date.valueOf(g.date), g.buyerId);
        if (current != null && !current.startsWith("Excel（")) return;
        store.putStatement(g.date, g.buyerId, total, actor);
    }

    // ========== 人の操作 ==========

    public Map<String, Object> pairBuyer(String companyName, Long customerId, String by) {
        if (companyName == null || companyName.isBlank()) throw new IllegalArgumentException("会社名がありません");
        if (customerId == null) throw new IllegalArgumentException("買主を選んでください");
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM customers WHERE id = ? AND merged_into_customer_id IS NULL",
                Integer.class, customerId);
        if (n == null || n == 0) throw new IllegalArgumentException("買主が見つかりません: " + customerId);
        String key = ExcelSaleLedgerJudge.key(companyName);
        if (key.isEmpty()) throw new IllegalArgumentException("会社名がありません");
        jdbc.update("INSERT INTO excel_buyer_aliases (match_key, raw_name, customer_id, created_at, created_by) VALUES (?, ?, ?, ?, ?) "
                        + "ON CONFLICT (match_key) DO UPDATE SET raw_name = EXCLUDED.raw_name, customer_id = EXCLUDED.customer_id, "
                        + "created_at = EXCLUDED.created_at, created_by = EXCLUDED.created_by",
                key, companyName.trim(), customerId, now(), by);
        Set<GroupKey> keys = new LinkedHashSet<>();
        for (GroupView v : views(inspection.ledgerStart(), LocalDate.now(JstBusinessDate.ZONE).plusDays(2))) {
            if (v.companyKeys.contains(key)) keys.add(new GroupKey(v.date, key));
        }
        String actor = excelActor(null, by);
        for (GroupKey k : keys) applyGroupSafely(k, actor, false);
        return Map.of("groups", keys.size());
    }

    public record RowRef(String workbookId, String clientId) {}

    /** 保留の版（並びずれ・日付会社品名の変化）を「この内容で正しい」として受け入れ、組を設定し直す */
    public int acceptReview(List<RowRef> refs, String by) {
        Set<GroupKey> keys = new LinkedHashSet<>();
        int n = 0;
        for (RowRef ref : refs == null ? List.<RowRef>of() : refs) {
            Head h = heads(ref.workbookId()).get(ref.clientId());
            if (h == null || h.pendingVersion == null) continue;
            Row before = rowsOf(ref.workbookId(), Map.of(h.clientId, h)).get(h.clientId + "#" + h.acceptedVersion);
            Row after = rowsOf(ref.workbookId(), Map.of(h.clientId, h)).get(h.clientId + "#" + h.pendingVersion);
            jdbc.update("UPDATE excel_sale_row_heads SET accepted_version = pending_version, pending_version = NULL, pending_reason = NULL, "
                            + "row_date = ?, updated_at = ?, updated_by = ? WHERE workbook_id = ? AND client_id = ?",
                    java.sql.Date.valueOf(after.date()), now(), by, ref.workbookId(), ref.clientId());
            if (before != null) keys.add(new GroupKey(before.date(), ExcelSaleLedgerJudge.key(before.companyName())));
            keys.add(new GroupKey(after.date(), ExcelSaleLedgerJudge.key(after.companyName())));
            n++;
        }
        for (GroupKey k : keys) applyGroupSafely(k, excelActor(null, by), false);
        return n;
    }

    /** Excel で消えた行: 伝票は残す（以後は数えない） */
    public void dismissDeleted(RowRef ref, String by) {
        int n = jdbc.update("UPDATE excel_sale_row_heads SET state = 'DISMISSED', updated_at = ?, updated_by = ? "
                + "WHERE workbook_id = ? AND client_id = ? AND state = 'SUSPECT_DELETED'", now(), by, ref.workbookId(), ref.clientId());
        if (n == 0) throw new IllegalStateException("この行は「Excel で消えた行」ではありません。読み込み直してください");
    }

    /**
     * 2 つの本に同じ行（同じ日・会社・品名）: この本の行を数えない。もう一方の本の行で組を設定し直す。
     * 同じ中身で送られ続ける間は数えない（中身が変われば通常の行へ戻り、もう一度ここで聞く）。
     */
    public void ignoreCopy(RowRef ref, String by) {
        GroupKey key = tx(false).execute(st -> {
            Head h = heads(ref.workbookId()).get(ref.clientId());
            if (h == null || !"ACTIVE".equals(h.state)) throw new IllegalStateException("この行は今は数えている行ではありません。読み込み直してください");
            Row row = rowsOf(ref.workbookId(), Map.of(h.clientId, h)).get(h.clientId + "#" + h.acceptedVersion);
            GroupKey k = new GroupKey(row.date(), ExcelSaleLedgerJudge.key(row.companyName()));
            GroupView g = viewsOf(Set.of(k)).get(k);
            boolean dup = g != null && g.rows.stream().anyMatch(r -> r.duplicate()
                    && ref.workbookId().equals(r.workbookId()) && ref.clientId().equals(r.clientId()));
            if (!dup) throw new IllegalStateException("この行はもう重なっていません。読み込み直してください");
            jdbc.update("UPDATE excel_sale_row_heads SET state = 'IGNORED_COPY', updated_at = ?, updated_by = ? "
                    + "WHERE workbook_id = ? AND client_id = ? AND state = 'ACTIVE'", now(), by, ref.workbookId(), ref.clientId());
            return k;
        });
        applyGroupSafely(key, excelActor(null, by), false);
    }

    /** Excel で消えた行: 伝票からも外す（裁定 307 の 6・人が押したときだけ） */
    public void removeFromSlip(RowRef ref, String by) {
        tx(false).executeWithoutResult(st -> {
            Head h = heads(ref.workbookId()).get(ref.clientId());
            if (h == null || !"SUSPECT_DELETED".equals(h.state)) {
                throw new IllegalStateException("この行は「Excel で消えた行」ではありません。読み込み直してください");
            }
            Row row = rowsOf(ref.workbookId(), Map.of(h.clientId, h)).get(h.clientId + "#" + h.acceptedVersion);
            Long buyer = aliases().get(ExcelSaleLedgerJudge.key(row.companyName()));
            if (buyer == null) throw new IllegalStateException("買主が分からないので、伝票を決められません");
            List<SlipInfo> slips = slipsOf(Set.of(buyer), row.date(), row.date().plusDays(1)).getOrDefault(row.date() + "|" + buyer, List.of());
            String pk = ExcelSaleLedgerJudge.key(row.productName());
            List<SlipLine> hits = new ArrayList<>();
            for (SlipInfo s : slips) for (SlipLine l : s.lines) if (pk.equals(ExcelSaleLedgerJudge.key(l.productName()))) hits.add(l);
            if (hits.size() != 1) {
                throw new IllegalStateException("伝票のどの行か 1 つに決められません（同じ品名が " + hits.size() + " 行）。伝票の画面で直してください");
            }
            SlipLine target = hits.get(0);
            List<SlipItem> items = slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                    .eq(SlipItem::getSlipId, target.slipId()).orderByAsc(SlipItem::getLineNo));
            if (items.size() <= 1) throw new IllegalStateException("伝票の最後の 1 行なので外せません。伝票ごと取り消すときは伝票の画面から");
            Slip slip = slipMapper.selectById(target.slipId());
            SaleCorrectionRequest req = new SaleCorrectionRequest();
            req.setVersion(slip.getVersion());
            List<SaleCorrectionRequest.Line> lines = new ArrayList<>();
            for (SlipItem it : items) if (!it.getId().equals(target.itemId())) lines.add(lineOf(it, null));
            req.setItems(lines);
            slipService.correctSaleRecord(target.slipId(), req, by);
            jdbc.update("UPDATE excel_sale_row_heads SET state = 'REMOVED', updated_at = ?, updated_by = ? WHERE workbook_id = ? AND client_id = ?",
                    now(), by, ref.workbookId(), ref.clientId());
            // 人が Excel に合わせて外した＝手入力ではない。次の送信で「手入力と違う」と聞き直さないよう、今の版を記録する
            GroupView g = viewsOf(Set.of(new GroupKey(row.date(), ExcelSaleLedgerJudge.key(row.companyName()))))
                    .get(new GroupKey(row.date(), ExcelSaleLedgerJudge.key(row.companyName())));
            Slip after = slipMapper.selectById(target.slipId());
            TreeMap<String, Integer> versions = new TreeMap<>();
            if (g != null) {
                SlipInfo s = new SlipInfo();
                s.id = target.slipId();
                versions = versionsFor(s, g.comparison, g);
            }
            recordApply(target.slipId(), "APPLIED", versions, after.getVersion(), by);
        });
    }

    /** 「Excel と手入力が違う」組で人が選ぶ: EXCEL＝Excel の数にする／MANUAL＝手入力のまま（この版の Excel では聞かない） */
    public void choose(LocalDate date, Long customerId, String choice, String by) {
        if (date == null || customerId == null) throw new IllegalArgumentException("日付と買主が要ります");
        List<GroupView> gs = views(date, date.plusDays(1)).stream().filter(v -> customerId.equals(v.buyerId)).toList();
        if (gs.isEmpty()) throw new IllegalStateException("この日のこの買主の Excel の行が見つかりません。読み込み直してください");
        GroupView g = gs.get(0);
        if ("EXCEL".equals(choice)) {
            tx(false).executeWithoutResult(st -> applyGroup(new GroupKey(g.date, g.companyKey), excelActor(null, by), true));
            return;
        }
        if (!"MANUAL".equals(choice)) throw new IllegalArgumentException("choice は EXCEL か MANUAL");
        List<SlipInfo> slips = slipsOf(Set.of(customerId), date, date.plusDays(1)).getOrDefault(date + "|" + customerId, List.of());
        for (SlipInfo s : slips) recordApply(s.id, "KEEP_MANUAL", versionsFor(s, g.comparison, g), s.version, by);
    }

    /** 別の場所から届いた同じ本: こちらを正にする（場所を書き換えて処理）／無視 */
    public SyncResult resolveCopy(String snapshotId, boolean accept, String by) {
        Map<String, Object> snap = jdbc.query("SELECT status, request_json, workbook_id, workbook_path FROM excel_sale_snapshots WHERE snapshot_id = ?",
                rs -> rs.next() ? Map.of("status", rs.getString(1), "json", rs.getString(2), "wb", rs.getString(3),
                        "path", Optional.ofNullable(rs.getString(4)).orElse("")) : null, snapshotId);
        if (snap == null || !"PENDING_COPY".equals(snap.get("status"))) {
            throw new IllegalStateException("この送信は確認待ちではありません。読み込み直してください");
        }
        if (!accept) {
            jdbc.update("UPDATE excel_sale_snapshots SET status = 'COPY_IGNORED', resolved_at = ?, resolved_by = ? WHERE snapshot_id = ?",
                    now(), by, snapshotId);
            return null;
        }
        SyncRequest req;
        try {
            req = objectMapper.readValue((String) snap.get("json"), SyncRequest.class);
        } catch (Exception e) {
            throw new IllegalStateException("保存した送信が読めません", e);
        }
        Processed p = tx(false).execute(st -> {
            jdbc.update("UPDATE excel_sale_workbooks SET workbook_path = ? WHERE workbook_id = ?", blankToNull(req.workbookPath()), req.workbookId());
            jdbc.update("UPDATE excel_sale_snapshots SET status = 'DONE', resolved_at = ?, resolved_by = ? WHERE snapshot_id = ?", now(), by, snapshotId);
            return process(req, by, false);
        });
        String actor = excelActor(req.deviceId(), by);
        for (GroupKey g : p.touched()) applyGroupSafely(g, actor, false);
        List<GroupOut> groups = new ArrayList<>();
        for (GroupView v : viewsOf(p.touched()).values()) groups.add(new GroupOut(v.date, v.companyName, v.buyerId, v.status));
        SyncResult result = new SyncResult(snapshotId, p.counts(), p.rejected(), groups, p.review());
        jdbc.update("UPDATE excel_sale_snapshots SET result_json = ? WHERE snapshot_id = ?", toJson(result), snapshotId);
        return result;
    }

    // ========== 画面の頭 ==========

    /** 画面（売鉄記録）へ: 最後に届いた時刻・要確認の数・期間の組・確認待ちの副本 */
    public Map<String, Object> screen(LocalDate from, LocalDate toExclusive) {
        Map<String, Object> out = new LinkedHashMap<>();
        Map<String, Object> last = jdbc.query("SELECT workbook_name, last_device_id, last_received_at, last_received_by FROM excel_sale_workbooks "
                + "ORDER BY last_received_at DESC LIMIT 1", rs -> {
            if (!rs.next()) return null;
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("workbookName", rs.getString(1));
            m.put("deviceId", rs.getString(2));
            m.put("at", rs.getTimestamp(3).toLocalDateTime());
            m.put("by", rs.getString(4));
            return m;
        });
        out.put("lastReceived", last);
        LocalDate start = inspection.ledgerStart();
        LocalDate f = from.isBefore(start) ? start : from;
        List<GroupView> groups = f.isBefore(toExclusive) ? views(f, toExclusive) : List.of();
        out.put("groups", groups);
        List<Map<String, Object>> copies = jdbc.query("SELECT s.snapshot_id, s.workbook_id, w.workbook_name, w.workbook_path, s.workbook_path, "
                        + "s.device_id, s.received_at, s.received_by FROM excel_sale_snapshots s LEFT JOIN excel_sale_workbooks w "
                        + "ON w.workbook_id = s.workbook_id WHERE s.status = 'PENDING_COPY' ORDER BY s.received_at",
                (rs, i) -> {
                    Map<String, Object> m = new LinkedHashMap<>();
                    m.put("snapshotId", rs.getString(1));
                    m.put("workbookName", rs.getString(3));
                    m.put("knownPath", rs.getString(4));
                    m.put("path", rs.getString(5));
                    m.put("deviceId", rs.getString(6));
                    m.put("receivedAt", rs.getTimestamp(7).toLocalDateTime());
                    m.put("receivedBy", rs.getString(8));
                    return m;
                });
        out.put("pendingCopies", copies);
        // 要確認の数は期間に関係なく帳簿の起点から（頭の数字は「全部でいくつ残っているか」）
        List<GroupView> reviewGroups = new ArrayList<>();
        for (GroupView g : views(start, LocalDate.now(JstBusinessDate.ZONE).plusDays(2))) if (!g.needs.isEmpty()) reviewGroups.add(g);
        out.put("reviewGroups", reviewGroups);
        out.put("reviewCount", copies.size() + reviewGroups.size());
        out.put("ledgerStart", start.toString());
        return out;
    }

    // ========== 小物 ==========

    private String toJson(Object o) {
        try {
            return objectMapper.writeValueAsString(o);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private static String trim(String s) {
        return s == null ? null : s.trim();
    }
}
