package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.util.SaleCorrectionDiff;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * 売鉄記録の抽屉の「この仕切の経緯」（第 3 便 E）。1 つの仕切（日 × 買主）の伝票に起きたことを古い順に並べる。
 *
 * <p><b>新しく記録するものは無い。</b>伝票の監査（{@code slip_audit_log}）・当社計量の写し（{@code sale_record_baselines}）・
 * 仕切書の合計（{@code sale_statements}・上書きなので最後の 1 回だけ）・税理士資料（{@code monthly_tax_reports}）を読むだけ。
 * 入金は画面が既に持っている（検収の一覧の応答・入金の後に読み直される）ので、ここでは返さず画面が混ぜる。</p>
 *
 * <p>自動保存（700ms・裁定 258）は打つたびに {@code SALE_CORRECT} を 1 行書く（11-11 生産: 1 人 4 分で 10 行）。
 * そのまま並べると経緯が「直した」で埋まるので、<b>同じ伝票・同じ人・間が {@value #MERGE_MINUTES} 分以内で
 * 間に別の出来事が無い</b>訂正は 1 件に畳み、最初の前から最後の後までの差で書く（{@code saves} に畳んだ回数）。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class SaleRecordHistoryService {

    /** 1 つの仕切（日 × 買主）の枚数の上限。実際は数枚・巨大な依頼で監査を全部読まないための柵 */
    public static final int MAX_SLIPS = 100;
    static final long MERGE_MINUTES = 10;
    /**
     * 明細を入れ替える監査（訂正・開単画面での修正・Excel 同期の上書き）。ほかの行は new_data を読まない（伝票まるごとの JSON で重い）。
     * 🔴 ここに無い動作が明細を入れ替えると、次の訂正が<b>その前の明細</b>と比べ、他人の変更を訂正した人のせいにする
     * （{@code VBA_UPDATE} は明細を消して入れ直す・Codex #1570）
     */
    static final List<String> ITEM_ACTIONS = List.of("SALE_CORRECT", "UPDATE", "VBA_UPDATE");
    /** 少なく入った差額を振込手数料として締めた（261③・{@link SalesInspectionService#recordPayment} が伝票ごとに書く） */
    static final String FEE_ACTION = "SALE_PAYMENT_FEE";
    /**
     * 入金の充て先を直した（配分を直す・{@link SalesInspectionService#reallocatePayment}）。関わった伝票ごとに同じ中身で 1 行ずつ在るので、
     * 経緯には 1 回の直し（new_data の {@code reallocId}）につき 1 件だけ出す（2 枚の組で 2 回言わない）
     */
    static final String REALLOC_ACTION = "SALE_PAYMENT_REALLOC";

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    private final SaleInspectionStore store;
    private final SaleStatementOriginalService originals;

    /** 一覧（{@link SalesInspectionService}）と同じ設定値。これより前の買い手名義の仕入（救済行）も売鉄記録に載る */
    @Value("${app.sales-record.judgment-epoch:2026-09-01T00:00:00}")
    private String judgmentEpochRaw = "2026-09-01T00:00:00";

    public record AuditRow(long id, long slipId, Integer slipNo, String action, String by, LocalDateTime at, String newData) {}

    public record TaxVersion(String yearMonth, int version, LocalDateTime at, String by) {}

    /** 仕切書の合計（日 × 買主に 1 つ・上書き）。時刻は最後に入れた時 */
    public record StatementRow(java.math.BigDecimal total, LocalDateTime at, String by) {}

    /** 売上明細書の版 1 つ（V208）。刷り直しと確定前の出力は行を作らないので、ここには出ない */
    public record DocumentRow(int version, LocalDateTime at, String by) {}

    public Map<String, Object> history(List<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        List<Long> ids = new ArrayList<>(new LinkedHashSet<>(slipIds));
        if (ids.size() > MAX_SLIPS) throw new IllegalArgumentException("一度に読めるのは " + MAX_SLIPS + " 枚までです");
        NamedParameterJdbcTemplate named = new NamedParameterJdbcTemplate(jdbc);
        // 口径は一覧と同じ（売り＋ epoch 前の救済行）。区分 SALE だけで絞ると、一覧で開ける救済行の経緯が「記録なし」になる（Codex #1576）
        MapSqlParameterSource p = new MapSqlParameterSource("ids", ids).addValue("itemActions", ITEM_ACTIONS).addValue("feeAction", FEE_ACTION).addValue("reallocAction", REALLOC_ACTION)
                .addValue("epoch", LocalDateTime.parse(judgmentEpochRaw));
        String inLedger = SalesInspectionService.IN_LEDGER_S;
        List<AuditRow> rows = named.query(
                "SELECT a.id, a.slip_id, a.slip_no, a.action, a.operator_name, a.created_at, "
                        + "CASE WHEN a.action IN (:itemActions) OR a.action IN (:feeAction, :reallocAction) THEN a.new_data::text END AS new_data "
                        + "FROM slip_audit_log a JOIN slips s ON s.id = a.slip_id LEFT JOIN customers c ON c.id = s.customer_id "
                        + "WHERE a.slip_id IN (:ids) AND " + inLedger + " ORDER BY a.created_at, a.id",
                p, (rs, i) -> new AuditRow(rs.getLong("id"), rs.getLong("slip_id"), (Integer) rs.getObject("slip_no"),
                        rs.getString("action"), rs.getString("operator_name"),
                        rs.getTimestamp("created_at") == null ? null : rs.getTimestamp("created_at").toLocalDateTime(),
                        rs.getString("new_data")));
        List<String> months = named.queryForList(
                "SELECT DISTINCT to_char(s.transaction_date, 'YYYY-MM') FROM slips s LEFT JOIN customers c ON c.id = s.customer_id "
                        + "WHERE s.id IN (:ids) AND " + inLedger + " AND s.transaction_date IS NOT NULL", p, String.class);
        List<TaxVersion> tax = months.isEmpty() ? List.of() : named.query(
                "SELECT year_month, version, generated_at, operator_name FROM monthly_tax_reports "
                        + "WHERE year_month IN (:months) AND generated_at IS NOT NULL ORDER BY generated_at, version",
                new MapSqlParameterSource("months", months),
                (rs, i) -> new TaxVersion(rs.getString(1), rs.getInt(2), rs.getTimestamp(3).toLocalDateTime(), rs.getString(4)));
        List<StatementRow> statements = named.query(
                "SELECT st.statement_total, st.updated_at, st.updated_by FROM sale_statements st "
                        + "JOIN (SELECT DISTINCT s.transaction_date::date AS d, s.customer_id FROM slips s "
                        + "      LEFT JOIN customers c ON c.id = s.customer_id "
                        + "      WHERE s.id IN (:ids) AND " + inLedger + " AND s.customer_id IS NOT NULL) g "
                        + "  ON g.d = st.transaction_date AND g.customer_id = st.customer_id ORDER BY st.updated_at",
                p, (rs, i) -> new StatementRow(rs.getBigDecimal(1),
                        rs.getTimestamp(2) == null ? null : rs.getTimestamp(2).toLocalDateTime(), rs.getString(3)));
        List<DocumentRow> documents = named.query(
                "SELECT d.version, d.created_at, d.created_by FROM sale_statement_documents d "
                        + " WHERE d.id IN (SELECT l.document_id FROM sale_statement_document_slips l WHERE l.slip_id IN (:ids)) ORDER BY d.id",
                p, (rs, i) -> new DocumentRow(rs.getInt(1), rs.getTimestamp(2).toLocalDateTime(), rs.getString(3)));
        List<Map<String, Object>> events = build(rows, store.baselines(ids), tax, statements, originals.list(ids), documents, objectMapper);
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("events", events);
        return out;
    }

    /** 監査の行・当社計量の写し・税理士資料の版・仕切書の原本から経緯を組む（古い順）。純粋に組むだけ */
    static List<Map<String, Object>> build(List<AuditRow> rows, Map<Long, String> baselines, List<TaxVersion> tax,
                                           List<StatementRow> statements, List<SaleStatementOriginalService.Meta> originals,
                                           ObjectMapper om) {
        return build(rows, baselines, tax, statements, originals, List.of(), om);
    }

    static List<Map<String, Object>> build(List<AuditRow> rows, Map<Long, String> baselines, List<TaxVersion> tax,
                                           List<StatementRow> statements, List<SaleStatementOriginalService.Meta> originals,
                                           List<DocumentRow> documents, ObjectMapper om) {
        List<Map<String, Object>> events = new ArrayList<>();
        Map<Long, List<SaleCorrectionDiff.Line>> state = new HashMap<>();
        /** 明細を入れ替えたのに中身が読めなかった伝票。次の訂正は「直す前が分からない」にする（当社計量の写しへ戻らない） */
        java.util.Set<Long> lost = new java.util.HashSet<>();
        /** 伝票ごとの、まだ畳める訂正（最後の出来事が訂正のときだけ在る） */
        Map<Long, Run> open = new HashMap<>();
        // 仕切書の合計・税理士資料の版は伝票の監査に無い。間に挟まった訂正を畳むと、畳んだ件の時刻（最後の保存）が
        // それらの後ろへ回り、「直してから仕切書を入れた」が逆に読める（A #1570 ③）。挟まったら畳まない
        List<LocalDateTime> fences = new ArrayList<>();
        for (TaxVersion t : tax) if (t.at() != null) fences.add(t.at());
        for (StatementRow st : statements) if (st.at() != null) fences.add(st.at());
        // 明細書の版は「その時の数字を紙にした」印。前後の訂正を 1 件に畳むと、どの数字で出したかが読めなくなる
        for (DocumentRow d : documents) if (d.at() != null) fences.add(d.at());
        // 原本の取り込みを畳むときは、伝票の監査（訂正・確定…）も柵にする。訂正を畳むときは原本の出来事も柵にする
        List<LocalDateTime> originalFences = new ArrayList<>(fences);
        for (AuditRow r : rows) if (r.at() != null) originalFences.add(r.at());
        for (SaleStatementOriginalService.Meta m : originals) {
            if (m.retiredAt() != null) { fences.add(m.retiredAt()); originalFences.add(m.retiredAt()); }
            if (m.createdAt() != null) fences.add(m.createdAt());
        }
        List<AuditRow> sorted = new ArrayList<>(rows);
        sorted.sort(Comparator.comparing(AuditRow::at, Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparingLong(AuditRow::id));
        Set<String> reallocSeen = new HashSet<>();
        for (AuditRow r : sorted) {
            // SQL と同じ口径: 明細を入れ替える動作だけ中身を読む（他の動作の new_data は SQL が NULL にしている）
            boolean replacesItems = ITEM_ACTIONS.contains(r.action());
            List<SaleCorrectionDiff.Line> after = replacesItems ? items(om, r.newData()) : List.of();
            if ("SALE_CORRECT".equals(r.action())) {
                Run run = open.get(r.slipId());
                if (run != null && sameHand(run.by, r.by()) && r.at() != null && run.lastAt != null
                        && Duration.between(run.lastAt, r.at()).toMinutes() < MERGE_MINUTES
                        && !fencedBetween(fences, run.lastAt, r.at())) {
                    run.extend(r, after);
                } else {
                    List<SaleCorrectionDiff.Line> before = lost.contains(r.slipId()) ? null : state.get(r.slipId());
                    if (before == null && !lost.contains(r.slipId()) && baselines.get(r.slipId()) != null)
                        before = items(om, baselines.get(r.slipId()));
                    run = new Run(r, before, after);
                    open.put(r.slipId(), run);
                    events.add(run.event);
                }
                run.render();
            } else {
                // 同じ仕切のほかの伝票の出来事（確定・計入・作廃…）も柵: その伝票の分だけ閉じると、別の伝票の訂正が
                // この出来事を跨いで畳まれ、「確定の前に直した」が確定の後ろへ回る（Codex #1576）。訂正どうしは柵にしない
                open.clear();
                Map<String, Object> realloc = REALLOC_ACTION.equals(r.action()) ? reallocOf(om, r.newData()) : null;
                if (realloc != null && realloc.get("reallocId") != null && !reallocSeen.add(String.valueOf(realloc.get("reallocId")))) continue;
                Map<String, Object> e = base(r.at(), "audit");
                e.put("action", r.action());
                e.put("slipId", r.slipId());
                e.put("slipNo", r.slipNo());
                e.put("by", r.by());
                // 振込手数料として締めた（261③）の額は監査の new_data が持つ。入金を取り消して FEE の行が消えても残る（線主 11-13 追記）
                if (FEE_ACTION.equals(r.action())) e.put("fee", feeOf(om, r.newData()));
                // 充て先を直した（前→後・額）。入金を取り消しても監査に残る
                if (realloc != null) e.put("realloc", realloc);
                events.add(e);
            }
            if (!after.isEmpty()) {
                state.put(r.slipId(), after);
                lost.remove(r.slipId());
            } else if (replacesItems) {
                state.remove(r.slipId());
                lost.add(r.slipId());
            }
        }
        for (TaxVersion t : tax) {
            Map<String, Object> e = base(t.at(), "taxReport");
            e.put("yearMonth", t.yearMonth());
            e.put("version", t.version());
            e.put("by", t.by());
            events.add(e);
        }
        for (StatementRow st : statements) {
            Map<String, Object> e = base(st.at(), "statement");
            e.put("total", st.total());
            e.put("by", st.by());
            events.add(e);
        }
        for (DocumentRow d : documents) {
            Map<String, Object> e = base(d.at(), "document");
            e.put("version", d.version());
            e.put("by", d.by());
            events.add(e);
        }
        originalEvents(originals, originalFences, events);
        events.sort(Comparator.comparing(e -> (String) e.get("at"), Comparator.nullsFirst(Comparator.naturalOrder())));
        return events;
    }

    /**
     * 仕切書の原本の出来事。取り込みは<b>同じ人・間が {@value #MERGE_MINUTES} 分以内・間に別の出来事が無い</b>ものを 1 件に畳む
     * （FAX 3 枚を続けて落とすと 3 行になる）。差し替えで入った 1 枚は取り込みに数えず、旧い 1 枚の「差し替え」の件に書く。
     * 取り下げた 1 枚も、取り込んだ事実は消さない。
     */
    private static void originalEvents(List<SaleStatementOriginalService.Meta> originals, List<LocalDateTime> fences,
                                       List<Map<String, Object>> events) {
        java.util.Set<Long> replaced = new java.util.HashSet<>();
        for (SaleStatementOriginalService.Meta m : originals) if (m.replacesId() != null) replaced.add(m.replacesId());
        List<SaleStatementOriginalService.Meta> sorted = new ArrayList<>(originals);
        sorted.sort(Comparator.comparing(SaleStatementOriginalService.Meta::createdAt, Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparingLong(SaleStatementOriginalService.Meta::id));
        Map<String, Object> open = null;
        String openBy = null;
        LocalDateTime openAt = null;
        for (SaleStatementOriginalService.Meta m : sorted) {
            if (m.replacesId() != null) continue;
            if (open != null && sameHand(openBy, m.createdBy()) && openAt != null && m.createdAt() != null
                    && Duration.between(openAt, m.createdAt()).toMinutes() < MERGE_MINUTES
                    && !fencedBetween(fences, openAt, m.createdAt())) {
                open.put("count", (Integer) open.get("count") + 1);
                open.put("at", m.createdAt().toString());
            } else {
                open = base(m.createdAt(), "original");
                open.put("by", m.createdBy());
                open.put("count", 1);
                openBy = m.createdBy();
                events.add(open);
            }
            openAt = m.createdAt();
        }
        for (SaleStatementOriginalService.Meta m : originals) {
            if (m.retiredAt() == null) continue;
            Map<String, Object> e = base(m.retiredAt(), "originalRetired");
            e.put("by", m.retiredBy());
            e.put("reason", m.retireReason());
            e.put("replaced", replaced.contains(m.id()));
            events.add(e);
        }
    }

    /** from より後・to まで（from と同時刻は挟まない・to と同時刻は挟むと見る）に柵の出来事が在るか */
    private static boolean fencedBetween(List<LocalDateTime> fences, LocalDateTime from, LocalDateTime to) {
        for (LocalDateTime f : fences) if (f.isAfter(from) && !f.isAfter(to)) return true;
        return false;
    }

    private static boolean sameHand(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private static Map<String, Object> base(LocalDateTime at, String kind) {
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("at", at == null ? null : at.toString());
        e.put("kind", kind);
        return e;
    }

    private static List<SaleCorrectionDiff.Line> items(ObjectMapper om, String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            JsonNode n = om.readTree(json);
            return SaleCorrectionDiff.linesOf(n.isArray() ? n : n.get("items"));
        } catch (Exception e) {
            log.warn("経緯: 明細の JSON を読めませんでした（{} 文字）", json.length());
            return List.of();
        }
    }

    /** 畳んだ訂正 1 件 */
    private static final class Run {
        final Map<String, Object> event;
        final String by;
        final List<SaleCorrectionDiff.Line> before;
        List<SaleCorrectionDiff.Line> after;
        LocalDateTime lastAt;
        int saves = 1;

        Run(AuditRow r, List<SaleCorrectionDiff.Line> before, List<SaleCorrectionDiff.Line> after) {
            this.by = r.by();
            this.before = before;
            this.after = after;
            this.lastAt = r.at();
            this.event = base(r.at(), "correct");
            event.put("slipId", r.slipId());
            event.put("slipNo", r.slipNo());
            event.put("by", r.by());
        }

        void extend(AuditRow r, List<SaleCorrectionDiff.Line> next) {
            if (!next.isEmpty()) after = next;
            lastAt = r.at();
            saves++;
            event.put("at", r.at() == null ? null : r.at().toString());
        }

        void render() {
            event.put("saves", saves);
            // 直す前が分からない（写しが無い・中身の無い記録）ときは差を作らない。空の差を「何も変えていない」と読ませない
            boolean known = before != null && !before.isEmpty() && !after.isEmpty();
            event.put("known", known);
            event.put("changes", known ? SaleCorrectionDiff.diff(before, after) : List.of());
        }
    }

    /** 配分を直した監査の new_data（入金・前・後）。読めなければ null（直した事実だけを出す） */
    @SuppressWarnings("unchecked")
    static Map<String, Object> reallocOf(ObjectMapper om, String json) {
        if (json == null || json.isBlank()) return null;
        try {
            Map<String, Object> m = om.readValue(json, LinkedHashMap.class);
            return m.get("before") instanceof List && m.get("after") instanceof List ? m : null;
        } catch (Exception e) {
            return null;
        }
    }

    /** 監査の new_data（{@code {"fee":1320,...}}）から額。読めなければ null（額を言わずに締めた事実だけを出す） */
    static java.math.BigDecimal feeOf(ObjectMapper om, String json) {
        if (json == null || json.isBlank()) return null;
        try {
            com.fasterxml.jackson.databind.JsonNode n = om.readTree(json).get("fee");
            return n == null || !n.isNumber() ? null : n.decimalValue();
        } catch (Exception e) {
            return null;
        }
    }
}
