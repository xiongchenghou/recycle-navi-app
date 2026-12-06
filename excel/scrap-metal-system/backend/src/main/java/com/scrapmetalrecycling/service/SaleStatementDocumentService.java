package com.scrapmetalrecycling.service;

import com.baomidou.mybatisplus.core.conditions.query.LambdaQueryWrapper;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.entity.CompanySettings;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.entity.SlipItem;
import com.scrapmetalrecycling.mapper.SlipItemMapper;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.JstBusinessDate;
import com.scrapmetalrecycling.util.SaleCorrectionDiff;
import com.scrapmetalrecycling.util.SaleCorrectionSentences;
import com.scrapmetalrecycling.util.Sha256;
import com.scrapmetalrecycling.util.UnitRule;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.sql.PreparedStatement;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeSet;

/**
 * 売上明細書（買主用・社内用）を出す（売鉄記録 第 3 便 A・V208〔仮番〕・裁定 261）。
 *
 * <p><b>確定した仕切</b>（どの伝票も売上に入っていて、確定の印か錠が在る）は、初めて出した時に買主へ見せる中身を写して
 * 版にする。中身が同じ間は何度刷ってもその写しから出し、直してもう一度確定した後に刷ると次の版（第 2 版・訂正）になる。
 * <b>確定前</b>は写しも版も作らず、その時の数字に「未確定」と刷る —— 釦は状態で出入りしない（裁定 111）。</p>
 *
 * <p>この紙は請求書ではない。版を出しても伝票は錠されない（裁定 261）。紙のどこにも「請求書」と書かない。</p>
 *
 * <p>社内用の下半分（当社の計量・差・変えた所・確定した人・原本の枚数）は<b>刷った時点の事実</b>で、版には写さない。
 * 版が証明するのは「買主へどの数字を見せたか」だけ。</p>
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class SaleStatementDocumentService {

    public static final String BUYER = "BUYER";
    public static final String INTERNAL = "INTERNAL";
    static final int SCHEMA = 1;
    static final int MAX_SLIPS = SaleRecordHistoryService.MAX_SLIPS;
    private static final DateTimeFormatter FILE_DATE = DateTimeFormatter.ofPattern("yyyyMMdd");

    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    private final SlipMapper slipMapper;
    private final SlipItemMapper slipItemMapper;
    private final SaleInspectionStore store;
    private final SaleStatementOriginalService originals;
    private final CompanySettingsService companySettingsService;
    private final SaleStatementDocumentPdf pdf;

    // ---- 版に写す中身 ----

    /** 明細 1 行。quantity は正味（単位が「本」なら本数）。taxIncluded＝この行の単価・金額は税込 */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Line(String name, BigDecimal quantity, String unit, BigDecimal unitPrice, boolean taxIncluded, BigDecimal amount) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record SlipPart(long slipId, Integer slipNo, BigDecimal taxRate, BigDecimal tax, BigDecimal total, List<Line> lines) {}

    /** 買主へ見せる中身。指紋（content_sha256）はここだけから作る */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Content(String date, Long customerId, String customerName, List<SlipPart> slips,
                          BigDecimal subtotal, BigDecimal tax, BigDecimal total) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Issuer(String name, String address, String phone, String registration) {}

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Snapshot(int schema, Content content, Issuer issuer, BigDecimal statementTotal) {}

    /** 一覧の 1 版（中身は持たない） */
    public record Meta(long id, int version, String date, String customerName, BigDecimal totalAmount,
                       LocalDateTime createdAt, String createdBy) {}

    /** 刷った 1 枚。version が null＝確定前（写しなし） */
    public record Printed(byte[] pdf, String fileName, Integer version, Long documentId) {}

    private record Doc(long id, int version, String sha256, String snapshotJson, LocalDateTime createdAt) {}

    private record Group(Content content, boolean confirmed, List<Slip> slips, Map<Long, List<SlipItem>> items,
                         Map<Long, SaleInspectionStore.Check> checks) {}

    private NamedParameterJdbcTemplate named() {
        return new NamedParameterJdbcTemplate(jdbc);
    }

    /**
     * いまの仕切を刷る。確定していれば版の写しから（無ければ・中身が変わっていれば新しい版を作って）、確定前はその時の数字に「未確定」。
     */
    @Transactional
    public Printed print(Collection<Long> slipIds, String audience, String by) {
        String aud = audienceOf(audience);
        List<Long> ids = normalize(slipIds);
        lock(ids);
        // 行を掴んでから読む: 訂正の保存（伝票と明細を別々に書く）の途中の数字を版に写さない
        named().queryForList("SELECT id FROM slips WHERE id IN (:ids) ORDER BY id FOR UPDATE", new MapSqlParameterSource("ids", ids));
        Group g = collect(ids);
        LocalDateTime now = LocalDateTime.now(JstBusinessDate.ZONE);
        SaleStatementDocumentPdf.Internal internal = INTERNAL.equals(aud) ? internal(g, ids, now) : null;
        if (!g.confirmed()) {
            Snapshot live = new Snapshot(SCHEMA, g.content(), issuer(), statementTotal(g.content()));
            String name = fileName(g.content(), null, aud);
            return new Printed(pdf.render(new SaleStatementDocumentPdf.Paper(live, null, now, internal, title(name))), name, null, null);
        }
        String hash = fingerprint(g.content());
        Doc latest = latest(ids);
        Doc doc = latest != null && latest.sha256().equals(hash) ? latest : insert(ids, g.content(), hash, by, now);
        Snapshot snap = read(doc.snapshotJson());
        String name = fileName(snap.content(), doc.version(), aud);
        byte[] bytes = pdf.render(new SaleStatementDocumentPdf.Paper(snap, doc.version(), doc.createdAt(), internal, title(name)));
        return new Printed(bytes, name, doc.version(), doc.id());
    }

    /** 出した版を写しのまま刷り直す（買主用だけ。社内の事実は版に写していない） */
    @Transactional(readOnly = true)
    public Printed reprint(long documentId) {
        List<Doc> rows = jdbc.query("SELECT id, version, content_sha256, snapshot_json, created_at FROM sale_statement_documents WHERE id = ?",
                (rs, i) -> new Doc(rs.getLong(1), rs.getInt(2), rs.getString(3), rs.getString(4), rs.getTimestamp(5).toLocalDateTime()),
                documentId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("売上明細書の版が見つかりません");
        Doc doc = rows.get(0);
        Snapshot snap = read(doc.snapshotJson());
        String name = fileName(snap.content(), doc.version(), BUYER);
        byte[] bytes = pdf.render(new SaleStatementDocumentPdf.Paper(snap, doc.version(), doc.createdAt(), null, title(name)));
        return new Printed(bytes, name, doc.version(), doc.id());
    }

    /**
     * 仕切の伝票のどれかに結ばれた版を古い順に。confirmed＝いま刷ると版になる（false なら「未確定」で出る）、
     * currentId＝いまの中身と同じ版（在れば、刷ってもその写しから出るだけで版は増えない）。
     */
    @Transactional(readOnly = true)
    public Map<String, Object> list(Collection<Long> slipIds) {
        List<Long> ids = normalize(slipIds);
        Group g = collect(ids);
        List<Meta> metas = metas(ids);
        Long currentId = null;
        if (g.confirmed()) {
            Doc latest = latest(ids);
            if (latest != null && latest.sha256().equals(fingerprint(g.content()))) currentId = latest.id();
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("documents", metas);
        out.put("confirmed", g.confirmed());
        out.put("currentId", currentId);
        return out;
    }

    /** 経緯に並べるための版の一覧（伝票の検査はしない・読むだけ） */
    @Transactional(readOnly = true)
    public List<Meta> metas(Collection<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) return List.of();
        return named().query(
                "SELECT d.id, d.version, d.transaction_date, d.customer_name, d.total_amount, d.created_at, d.created_by "
                        + "  FROM sale_statement_documents d "
                        + " WHERE d.id IN (SELECT l.document_id FROM sale_statement_document_slips l WHERE l.slip_id IN (:ids)) "
                        + " ORDER BY d.id",
                new MapSqlParameterSource("ids", slipIds),
                (rs, i) -> new Meta(rs.getLong(1), rs.getInt(2), rs.getDate(3).toLocalDate().toString(), rs.getString(4),
                        rs.getBigDecimal(5), rs.getTimestamp(6).toLocalDateTime(), rs.getString(7)));
    }

    // ---- 集める ----

    private Group collect(List<Long> ids) {
        List<Slip> slips = new ArrayList<>(slipMapper.selectBatchIds(ids));
        if (slips.size() != ids.size()) throw new IllegalArgumentException("伝票が見つかりません。画面を読み直してください");
        slips.sort(Comparator.comparing((Slip s) -> s.getSlipNo() == null ? Integer.MAX_VALUE : s.getSlipNo()).thenComparing(Slip::getId));
        Slip first = slips.get(0);
        LocalDate date = null;
        for (Slip s : slips) {
            if ("VOID".equals(s.getStatus())) {
                throw new IllegalStateException("作廃済みの伝票が含まれています（伝票No." + s.getSlipNo() + "）。画面を読み直してください");
            }
            if (s.getTransactionDate() == null) throw new IllegalArgumentException("取引日の無い伝票です（伝票No." + s.getSlipNo() + "）");
            LocalDate d = s.getTransactionDate().toLocalDate();
            if (date == null) date = d;
            else if (!date.equals(d)) throw new IllegalArgumentException("日付の違う伝票が混ざっています。画面を読み直してください");
            boolean sameBuyer = Objects.equals(first.getCustomerId(), s.getCustomerId())
                    && (first.getCustomerId() != null || Objects.equals(first.getCustomerName(), s.getCustomerName()));
            if (!sameBuyer) throw new IllegalArgumentException("ほかの買主の伝票が混ざっています。画面を読み直してください");
        }
        Map<Long, List<SlipItem>> items = new HashMap<>();
        for (SlipItem it : slipItemMapper.selectList(new LambdaQueryWrapper<SlipItem>()
                .in(SlipItem::getSlipId, ids).orderByAsc(SlipItem::getSlipId).orderByAsc(SlipItem::getLineNo))) {
            items.computeIfAbsent(it.getSlipId(), k -> new ArrayList<>()).add(it);
        }
        Map<Long, SaleInspectionStore.Check> checks = store.checks(ids);
        Map<Long, Boolean> locked = new HashMap<>();
        named().query(
                "SELECT s.id, "
                        + " EXISTS (SELECT 1 FROM shipments sh WHERE sh.slip_id = s.id AND sh.source = 'SLIP' "
                        + "           AND COALESCE(sh.status,'') <> 'voided' AND sh.invoice_id IS NOT NULL) AS invoiced, "
                        + " (SELECT COALESCE(SUM(pa.allocated_amount),0) FROM payment_allocations pa JOIN shipments sh ON sh.id = pa.shipment_id "
                        + "   WHERE sh.slip_id = s.id AND sh.source = 'SLIP' AND COALESCE(sh.status,'') <> 'voided') AS received "
                        + " FROM slips s WHERE s.id IN (:ids)",
                new MapSqlParameterSource("ids", ids),
                rs -> { locked.put(rs.getLong(1), rs.getBoolean(2) || rs.getBigDecimal(3).signum() > 0); });

        List<SlipPart> parts = new ArrayList<>();
        BigDecimal tax = BigDecimal.ZERO, total = BigDecimal.ZERO;
        boolean confirmed = true;
        for (Slip s : slips) {
            boolean sale = "SALE".equals(s.getSlipType());
            // 外税の売り（V25 以降）だけが「税抜の単価」を持ち得る。旧い内税の売り・買い手名義の仕入は単価も金額も税込
            boolean external = sale && s.getTaxRate() != null;
            List<Line> lines = new ArrayList<>();
            for (SlipItem it : items.getOrDefault(s.getId(), List.of())) {
                lines.add(new Line(it.getProductName() == null ? "" : it.getProductName().strip(), norm(it.getNetWeight()),
                        UnitRule.effective(it.getUnit(), it.getProductName()), norm(it.getUnitPrice()),
                        !external || "INCL".equals(it.getPriceTaxMode()), norm(it.getAmount())));
            }
            parts.add(new SlipPart(s.getId(), s.getSlipNo(), s.getTaxRate() == null ? null : norm(s.getTaxRate()),
                    norm(s.getTaxAmount()), norm(s.getTotalAmount()), lines));
            tax = tax.add(norm(s.getTaxAmount()));
            total = total.add(norm(s.getTotalAmount()));
            confirmed &= sale && s.getSaleConfirmedAt() != null
                    && (checks.containsKey(s.getId()) || Boolean.TRUE.equals(locked.get(s.getId())));
        }
        Content content = new Content(date.toString(), first.getCustomerId(),
                first.getCustomerName() == null ? "" : first.getCustomerName().strip(), parts,
                norm(total.subtract(tax)), norm(tax), norm(total));
        return new Group(content, confirmed, slips, items, checks);
    }

    private SaleStatementDocumentPdf.Internal internal(Group g, List<Long> ids, LocalDateTime now) {
        Map<Long, String> baselines = store.baselines(ids);
        List<SaleStatementDocumentPdf.InternalSlip> rows = new ArrayList<>();
        for (Slip s : g.slips()) {
            List<SlipItem> items = g.items().getOrDefault(s.getId(), List.of());
            List<SaleCorrectionDiff.Line> nowLines = new ArrayList<>();
            BigDecimal nowKg = BigDecimal.ZERO;
            for (SlipItem it : items) {
                nowKg = nowKg.add(norm(it.getNetWeight()));
                String mode = "INCL".equals(it.getPriceTaxMode()) || "EXCL".equals(it.getPriceTaxMode()) ? it.getPriceTaxMode() : null;
                nowLines.add(new SaleCorrectionDiff.Line(it.getId(), it.getLineNo(), it.getProductName(), it.getGrossWeight(),
                        it.getEmptyWeight(), it.getDustDeduction(), it.getDustRate(), it.getWeightDeduction(), it.getNetWeight(),
                        it.getUnitPrice(), it.getSplitOfLineNo(), mode));
            }
            List<SaleCorrectionDiff.Line> base = baselineLines(baselines.get(s.getId()));
            boolean hasBaseline = !base.isEmpty();
            BigDecimal ourKg = nowKg;
            List<String> changes = List.of();
            if (hasBaseline) {
                ourKg = BigDecimal.ZERO;
                for (SaleCorrectionDiff.Line l : base) ourKg = ourKg.add(norm(l.net()));
                changes = SaleCorrectionDiff.diff(base, nowLines).stream().map(SaleCorrectionSentences::ja).toList();
            }
            SaleInspectionStore.Check c = g.checks().get(s.getId());
            rows.add(new SaleStatementDocumentPdf.InternalSlip(s.getSlipNo(), norm(ourKg), norm(nowKg), hasBaseline, changes,
                    c == null ? null : c.by(), c == null ? null : c.at()));
        }
        int originalCount = (int) originals.activeLinks(ids).stream().map(SaleStatementOriginalService.Link::originalId).distinct().count();
        return new SaleStatementDocumentPdf.Internal(now, rows, statementTotal(g.content()), originalCount);
    }

    private List<SaleCorrectionDiff.Line> baselineLines(String json) {
        if (json == null || json.isBlank()) return List.of();
        try {
            JsonNode n = objectMapper.readTree(json);
            return SaleCorrectionDiff.linesOf(n.isArray() ? n : n.get("items"));
        } catch (Exception e) {
            log.warn("売上明細書: 当社の計量の写しを読めませんでした（{} 文字）", json.length());
            return List.of();
        }
    }

    private Issuer issuer() {
        CompanySettings cs = companySettingsService.get();
        if (cs == null) return new Issuer(null, null, null, null);
        return new Issuer(blankToNull(cs.getCompanyName()), blankToNull(cs.getAddress()), blankToNull(cs.getPhone()),
                blankToNull(cs.getRegistrationNumber()));
    }

    /** 仕切書の合計（日 × 買主・打っていなければ null） */
    private BigDecimal statementTotal(Content c) {
        if (c.customerId() == null) return null;
        List<BigDecimal> rows = jdbc.query("SELECT statement_total FROM sale_statements WHERE transaction_date = ? AND customer_id = ?",
                (rs, i) -> rs.getBigDecimal(1), java.sql.Date.valueOf(LocalDate.parse(c.date())), c.customerId());
        return rows.isEmpty() || rows.get(0) == null ? null : norm(rows.get(0));
    }

    // ---- 版 ----

    /**
     * 仕切の伝票のどれかに結ばれた版のうち、いちばん後に作ったもの（＝「いまの中身と同じか」を比べる相手）。
     * 🔴 次の版の番号はここから取らない（{@link #nextVersion}）: 顧客の統合で別の買主の版が同じ仕切に集まると、
     * いちばん後に作った版がいちばん大きい番号とは限らない。
     */
    private Doc latest(List<Long> ids) {
        List<Doc> rows = named().query(
                "SELECT d.id, d.version, d.content_sha256, d.snapshot_json, d.created_at FROM sale_statement_documents d "
                        + " WHERE d.id IN (SELECT l.document_id FROM sale_statement_document_slips l WHERE l.slip_id IN (:ids)) "
                        + " ORDER BY d.id DESC LIMIT 1",
                new MapSqlParameterSource("ids", ids),
                (rs, i) -> new Doc(rs.getLong(1), rs.getInt(2), rs.getString(3), rs.getString(4), rs.getTimestamp(5).toLocalDateTime()));
        return rows.isEmpty() ? null : rows.get(0);
    }

    /** 次の版の番号＝この仕切の伝票に結ばれた版のいちばん大きい番号 + 1（画面の「次は第 n 版」と同じ数え方） */
    private int nextVersion(List<Long> ids) {
        Integer max = named().queryForObject(
                "SELECT MAX(d.version) FROM sale_statement_documents d "
                        + " WHERE d.id IN (SELECT l.document_id FROM sale_statement_document_slips l WHERE l.slip_id IN (:ids))",
                new MapSqlParameterSource("ids", ids), Integer.class);
        return max == null ? 1 : max + 1;
    }

    private Doc insert(List<Long> ids, Content content, String hash, String by, LocalDateTime now) {
        int version = nextVersion(ids);
        String json;
        try {
            json = objectMapper.writeValueAsString(new Snapshot(SCHEMA, content, issuer(), statementTotal(content)));
        } catch (Exception e) {
            throw new IllegalStateException("売上明細書の中身を写せませんでした: " + e.getMessage(), e);
        }
        Timestamp at = Timestamp.valueOf(now);
        GeneratedKeyHolder key = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(
                    "INSERT INTO sale_statement_documents (version, transaction_date, customer_id, customer_name, total_amount, "
                            + "content_sha256, snapshot_json, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", new String[]{"id"});
            ps.setInt(1, version);
            ps.setDate(2, java.sql.Date.valueOf(LocalDate.parse(content.date())));
            if (content.customerId() == null) ps.setNull(3, java.sql.Types.BIGINT); else ps.setLong(3, content.customerId());
            ps.setString(4, content.customerName());
            ps.setBigDecimal(5, content.total());
            ps.setString(6, hash);
            ps.setString(7, json);
            ps.setTimestamp(8, at);
            ps.setString(9, by);
            return ps;
        }, key);
        long id = key.getKey().longValue();
        for (Long slipId : ids) {
            jdbc.update("INSERT INTO sale_statement_document_slips (document_id, slip_id) VALUES (?, ?)", id, slipId);
        }
        log.info("売上明細書 第{}版: documentId={} 伝票={}件 by={}", version, id, ids.size(), by);
        return new Doc(id, version, hash, json, at.toLocalDateTime());
    }

    private Snapshot read(String json) {
        try {
            return objectMapper.readValue(json, Snapshot.class);
        } catch (Exception e) {
            throw new IllegalStateException("売上明細書の写しを読めませんでした: " + e.getMessage(), e);
        }
    }

    /**
     * 買主へ見せる中身の指紋。JSON の書き方（設定・版）に左右されないよう、自分で並べた文字列から作る。
     * 自社の名前・仕切書の合計・社内の事実は入れない —— それらが変わっても「買主へ見せた数字」は同じ版。
     */
    static String fingerprint(Content c) {
        // 顧客の番号は入れない: 紙に刷らない。顧客統合で番号だけ変わっても、同じ紙に次の版を付けない（名前が変われば紙が変わるので版が進む）
        StringBuilder sb = new StringBuilder("v1|").append(c.date()).append('|');
        text(sb, c.customerName()).append('\n');
        for (SlipPart s : c.slips()) {
            sb.append("S|").append(s.slipId()).append('|').append(s.slipNo()).append('|').append(num(s.taxRate())).append('|')
                    .append(num(s.tax())).append('|').append(num(s.total())).append('\n');
            for (Line l : s.lines()) {
                sb.append("L|");
                text(sb, l.name()).append('|').append(num(l.quantity())).append('|');
                text(sb, l.unit()).append('|').append(num(l.unitPrice())).append('|').append(l.taxIncluded() ? 'I' : 'E').append('|')
                        .append(num(l.amount())).append('\n');
            }
        }
        sb.append("T|").append(num(c.subtotal())).append('|').append(num(c.tax())).append('|').append(num(c.total()));
        return Sha256.hex(sb.toString().getBytes(StandardCharsets.UTF_8));
    }

    /** 長さを前に置く（品名に区切りの字が入っていても別の中身と同じ並びにならない） */
    private static StringBuilder text(StringBuilder sb, String s) {
        String v = s == null ? "" : s;
        return sb.append(v.length()).append(':').append(v);
    }

    private static String num(BigDecimal v) {
        return v == null ? "-" : norm(v).toPlainString();
    }

    /** 2200.00 と 2200.0 を同じ数にする（指紋と JSON の両方で使う） */
    static BigDecimal norm(BigDecimal v) {
        if (v == null) return BigDecimal.ZERO;
        BigDecimal s = v.stripTrailingZeros();
        return s.scale() < 0 ? s.setScale(0) : s;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }

    static String audienceOf(String audience) {
        if (audience == null || audience.isBlank() || BUYER.equals(audience)) return BUYER;
        if (INTERNAL.equals(audience)) return INTERNAL;
        throw new IllegalArgumentException("明細書の種類が分かりません: " + audience);
    }

    private static String title(String fileName) {
        return fileName.endsWith(".pdf") ? fileName.substring(0, fileName.length() - 4) : fileName;
    }

    static String fileName(Content c, Integer version, String audience) {
        String buyer = c.customerName().replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "").strip();
        return "売上明細書_" + (buyer.isEmpty() ? "買主" : buyer) + "_" + LocalDate.parse(c.date()).format(FILE_DATE)
                + (version == null ? "_未確定" : "_第" + version + "版") + (INTERNAL.equals(audience) ? "_社内用" : "") + ".pdf";
    }

    /** 同じ仕切への同時の出力を 1 本ずつにする（2 人が同時に押して同じ版が 2 つ出来ない） */
    private void lock(List<Long> slipIds) {
        for (Long id : new TreeSet<>(slipIds)) {
            jdbc.queryForObject("SELECT pg_advisory_xact_lock(hashtextextended(?, 207))", Object.class, "sale-document:" + id);
        }
    }

    private static List<Long> normalize(Collection<Long> slipIds) {
        if (slipIds == null || slipIds.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        TreeSet<Long> ids = new TreeSet<>();
        for (Long id : slipIds) if (id != null) ids.add(id);
        if (ids.isEmpty()) throw new IllegalArgumentException("伝票が指定されていません");
        if (ids.size() > MAX_SLIPS) throw new IllegalArgumentException("一度に扱えるのは " + MAX_SLIPS + " 枚までです");
        return new ArrayList<>(ids);
    }
}
