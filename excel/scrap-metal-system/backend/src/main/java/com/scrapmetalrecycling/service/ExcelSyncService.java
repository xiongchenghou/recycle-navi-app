package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CreateSlipRequest;
import com.scrapmetalrecycling.dto.SlipDTO;
import com.scrapmetalrecycling.dto.SlipItemDTO;
import com.scrapmetalrecycling.entity.Slip;
import com.scrapmetalrecycling.mapper.SlipMapper;
import com.scrapmetalrecycling.util.SlipContinuationPlan;
import com.scrapmetalrecycling.util.JstBusinessDate;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * Excel v4 双方向同期の後端（設計 docs/DESIGN-excel-v4-bidirectional-2026-11-17.md §3.2・阶段 ①）。
 *
 * <p><b>口径は持たない。</b>伝票の作成・修正・印刷状態は全部 {@link SlipService} の既存経路へ渡し、
 * 金額は後端が算出し直す（Excel が送ってきた正味・金額は捨てる＝原則 2「金額以後端為準」）。
 * ここが持つのは同期のための 4 つだけ:</p>
 * <ol>
 *   <li>変更の游標（{@code sync_changes} を触発器が書く・ここは読むだけ）</li>
 *   <li>clientId による新規作成の冪等（断線の補発で 2 枚にしない）</li>
 *   <li>baseVersion による修正の衝突検出（409 + 差分。「用我的」＝force は監査に残す）</li>
 *   <li>番号はサーバーだけが振る（有網＝その場で次の番号・断網中の伝票は仮番で受けて来網後に正式番号）</li>
 * </ol>
 *
 * <p>旧 VBA の端点（{@code /slips/vba-*}）には一切触れない —— 旧 xlsm が残っていても今まで通り動く。</p>
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class ExcelSyncService {

    public static final int CHANGES_PAGE = 200;
    public static final int RETENTION_DAYS = 30;
    /** 全量で一度に渡す期間の上限（日・両端を含む） */
    public static final int SNAPSHOT_MAX_DAYS = 31;
    /** 冪等キーの接頭辞。Web の画面キー（UUID そのまま）と名前空間を分ける */
    static final String KEY_PREFIX = "excel:";
    private static final Pattern UUID_RE =
            Pattern.compile("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
    private static final Pattern CURSOR_RE = Pattern.compile("^(\\d+)\\.(\\d+)$");

    private final JdbcTemplate jdbc;
    private final SlipService slipService;
    private final SlipMapper slipMapper;
    private final SlipAuditService slipAuditService;
    private final StatisticsService statisticsService;

    @Value("${app.excel-sync.purge.enabled:true}")
    private boolean purgeEnabled = true;

    // ================================================================
    // 1) 変更の游標
    // ================================================================

    public record Change(long seq, String entity, long entityId, Integer slipNo, Integer version,
                         String op, String source, LocalDateTime changedAt) {}

    /**
     * @param changes        変更行（同じ伝票が何度も出てよい。Excel は伝票を取り直すだけ）
     * @param cursor         次に渡す游標
     * @param hasMore        まだ続きがある（すぐ次を取ってよい）
     * @param resetRequired  游標が保持期間より古い、またはこの DB では在り得ない先の取引番号。Excel は全件を取り直す
     */
    public record ChangesPage(List<Change> changes, String cursor, boolean hasMore, boolean resetRequired) {}

    /**
     * 游標より後の変更を返す。
     *
     * <p>🔴 <b>游標は seq ではなく取引番号（xid8）で持つ。</b>bigserial は採番順であって commit 順ではない。
     * seq 11 が先に commit され seq 10 がまだ途中のときに「11 まで読んだ」とすると、10 は二度と返らない。
     * そこで游標は「その時点でまだ終わっていない最古の取引」（{@code pg_snapshot_xmin}）にする ——
     * それより後で commit する行は必ずその番号以上を持つ。代わりに同じ行が 2 回返ることはある（害は無い）。</p>
     *
     * <p>游標の形は {@code "<xid>.<seq>"}。{@code seq=0} は「その取引番号以上を全部」。
     * 頁送り（{@code hasMore=true}）は xmin より前に終わった取引の行だけで行い、游標はその範囲の最後の行の {@code xid.seq}。
     * xmin 以降に commit 済みの行は最後の頁にまとめて返し、游標は xmin に留める（遅れて commit する行を飛ばさない）。
     * 空（初回）なら変更は返さず今の游標だけを返す —— Excel は先に全件を取り込んでいる前提。</p>
     */
    @Transactional(readOnly = true)
    public ChangesPage changesSince(String cursor) {
        // xmin を先に取る: これより前の取引はこの時点で全部終わっているので、次の SELECT に必ず見える
        String xmin = jdbc.queryForObject("SELECT pg_snapshot_xmin(pg_current_snapshot())::text", String.class);
        if (cursor == null || cursor.isBlank()) {
            return new ChangesPage(List.of(), xmin + ".0", false, false);
        }
        var m = CURSOR_RE.matcher(cursor.trim());
        if (!m.matches()) throw new IllegalArgumentException("cursor の形が正しくありません: " + cursor);
        String xid = m.group(1);
        long seq = Long.parseLong(m.group(2));

        // 取り直しを求めるのは 2 つ: ①消去の水位より古い ②この DB では在り得ない先の取引番号
        // （DB の取り替え・時点への戻し等。黙って空を返すと、その間の変更を面板が永久に取りこぼす・11-18）
        Boolean purgedPast = jdbc.queryForObject(
                "SELECT EXISTS (SELECT 1 FROM sync_change_purges WHERE purged_through_xid >= ?::xid8) "
                        + "OR ?::xid8 > pg_snapshot_xmax(pg_current_snapshot())",
                Boolean.class, xid, xid);
        if (Boolean.TRUE.equals(purgedPast)) {
            return new ChangesPage(List.of(), xmin + ".0", false, true);
        }

        // 🔴 頁送りは「終わった取引」（xid < xmin）の行だけで行う（A 予審①・11-19）。
        // 頁の最後の行の xid が xmin 以上だと、そこへ游標を進めた後に xid の小さい取引が commit して、
        // その行が二度と返らない。xmin より前の取引は全部終わっているので、その範囲の中なら游標を進めてよい。
        String after = "(xid > ?::xid8 OR (xid = ?::xid8 AND seq > ?))";
        List<Object[]> settled = jdbc.query(
                CHANGE_COLUMNS + "WHERE " + after + " AND xid < ?::xid8 ORDER BY xid, seq LIMIT ?",
                CHANGE_ROW, xid, xid, seq, xmin, CHANGES_PAGE + 1);
        if (settled.size() > CHANGES_PAGE) {
            Object[] last = settled.get(CHANGES_PAGE - 1);
            List<Change> changes = new ArrayList<>();
            for (int i = 0; i < CHANGES_PAGE; i++) changes.add((Change) settled.get(i)[0]);
            return new ChangesPage(changes, last[1] + "." + ((Change) last[0]).seq(), true, false);
        }
        // 終わった行が 1 頁に収まったら、xmin 以降に commit 済みの行も上限なしで足し、游標は xmin に留める。
        // 次の poll はまた xmin から読むので、まだ途中の取引が後で commit しても落ちない（同じ行が 2 回返るのは無害）。
        // ここに上限を付けると、長い取引が xmin を押さえている間、同じ先頭だけを返し続けて残りに届かない
        List<Change> changes = new ArrayList<>();
        for (Object[] row : settled) changes.add((Change) row[0]);
        jdbc.query(CHANGE_COLUMNS + "WHERE " + after + " AND xid >= ?::xid8 ORDER BY xid, seq",
                CHANGE_ROW, xid, xid, seq, xmin).forEach(row -> changes.add((Change) row[0]));
        return new ChangesPage(changes, xmin + ".0", false, false);
    }

    private static final String CHANGE_COLUMNS =
            "SELECT seq, entity, entity_id, slip_no, version, op, source, changed_at, xid::text FROM sync_changes ";
    private static final org.springframework.jdbc.core.RowMapper<Object[]> CHANGE_ROW =
            (rs, i) -> new Object[]{new Change(rs.getLong(1), rs.getString(2), rs.getLong(3),
                    (Integer) rs.getObject(4), (Integer) rs.getObject(5), rs.getString(6), rs.getString(7),
                    rs.getTimestamp(8).toLocalDateTime()), rs.getString(9)};

    /** 30 日より古い変更行を消し、消した水位を残す（毎日 03:40 JST） */
    @Scheduled(cron = "0 40 3 * * *", zone = "Asia/Tokyo")
    public void purgeOldChanges() {
        if (!purgeEnabled) return;
        purgeChangesBefore(LocalDateTime.now(JstBusinessDate.ZONE).minusDays(RETENTION_DAYS));
    }

    public int purgeChangesBefore(LocalDateTime cutoff) {
        String maxXid = jdbc.queryForObject(
                "SELECT max(xid)::text FROM sync_changes WHERE changed_at < ?", String.class, cutoff);
        if (maxXid == null) return 0;
        // 水位の取引番号以下は全部消す（同じ取引の新しい行だけ残ると游標の判定と食い違う）
        int n = jdbc.update("DELETE FROM sync_changes WHERE xid <= ?::xid8", maxXid);
        jdbc.update("INSERT INTO sync_change_purges (purged_through_xid, purged_at) VALUES (?::xid8, ?)",
                maxXid, LocalDateTime.now(JstBusinessDate.ZONE));
        log.info("Excel 同期: {} より古い変更行 {} 件を消しました（水位 xid {}）", cutoff, n, maxXid);
        return n;
    }

    // ================================================================
    // 2) 伝票の読み・作成・修正
    // ================================================================

    @Transactional(readOnly = true)
    public SlipDTO getSlip(Integer slipNo) {
        SlipDTO dto = slipService.getBySlipNo(slipNo);
        if (dto == null) throw new ResourceNotFoundException("伝票が見つかりません: No." + slipNo);
        return dto;
    }

    /**
     * 変更の頁を伝票の中身へ: 取れた伝票と、もう無い番号（物理削除など）と、
     * 番号ごとの「最後に直した人・時刻・側」（面板の黄色の帯。409 の changedBy/changedAt/changedVia と同じ出どころ）
     */
    public record LookupResult(List<SlipDTO> slips, List<Integer> missing, Map<Integer, LastChange> lastChanged) {}

    /**
     * 伝票を最後に直した人・時刻（{@code slip_audit_log} の最新行）と側（{@code sync_changes} の最新行の source:
     * WEB／EXCEL）。表は増やさない。どれも見つからなければ null（監査の無い経路・30 日の消去後）。
     * 人・時刻と側は別の表から取るので、監査を書かない経路（例: 旧 VBA 同期）が最後だと食い違うことがある。
     */
    public record LastChange(String changedBy, LocalDateTime changedAt, String changedVia) {}

    /** id → 最後の変更（1 回の問い合わせずつ・頁の上限 {@link #CHANGES_PAGE} 枚まで） */
    private Map<Long, LastChange> lastChanges(java.util.Collection<Long> ids) {
        Map<Long, LastChange> out = new LinkedHashMap<>();
        if (ids.isEmpty()) return out;
        Long[] arr = ids.toArray(new Long[0]);
        Map<Long, String> via = new java.util.HashMap<>();
        jdbc.query(con -> {
            var ps = con.prepareStatement("SELECT DISTINCT ON (entity_id) entity_id, source FROM sync_changes "
                    + "WHERE entity = 'SLIP' AND entity_id = ANY (?) ORDER BY entity_id, seq DESC");
            ps.setArray(1, con.createArrayOf("bigint", arr));
            return ps;
        }, rs -> { via.put(rs.getLong(1), rs.getString(2)); });
        Map<Long, Object[]> audit = new java.util.HashMap<>();
        jdbc.query(con -> {
            var ps = con.prepareStatement("SELECT DISTINCT ON (slip_id) slip_id, operator_name, created_at "
                    + "FROM slip_audit_log WHERE slip_id = ANY (?) ORDER BY slip_id, created_at DESC, id DESC");
            ps.setArray(1, con.createArrayOf("bigint", arr));
            return ps;
        }, rs -> {
            java.sql.Timestamp ts = rs.getTimestamp(3);
            audit.put(rs.getLong(1), new Object[]{rs.getString(2), ts == null ? null : ts.toLocalDateTime()});
        });
        for (Long id : ids) {
            Object[] a = audit.get(id);
            String v = via.get(id);
            if (a == null && v == null) continue;
            out.put(id, new LastChange(a == null ? null : (String) a[0], a == null ? null : (LocalDateTime) a[1], v));
        }
        return out;
    }

    /**
     * 変更の頁 1 つ分（最大 {@link #CHANGES_PAGE} 個）の番号を 1 回で伝票にする。作廃は status=VOID のまま返す。
     * 重複・null は捨てる。
     */
    @Transactional(readOnly = true)
    public LookupResult lookupSlips(List<Integer> slipNos) {
        if (slipNos == null) throw new IllegalArgumentException("slipNos が必要です");
        java.util.LinkedHashSet<Integer> want = new java.util.LinkedHashSet<>();
        for (Integer n : slipNos) if (n != null) want.add(n);
        if (want.size() > CHANGES_PAGE) {
            throw new IllegalArgumentException("一度に取れる伝票は " + CHANGES_PAGE + " 枚までです");
        }
        List<SlipDTO> found = slipService.getBySlipNos(want);
        java.util.Set<Integer> got = new java.util.HashSet<>();
        for (SlipDTO d : found) got.add(d.getSlipNo());
        List<Integer> missing = new ArrayList<>();
        for (Integer n : want) if (!got.contains(n)) missing.add(n);
        Map<Long, LastChange> byId = lastChanges(found.stream().map(SlipDTO::getId).toList());
        Map<Integer, LastChange> lastChanged = new LinkedHashMap<>();
        for (SlipDTO d : found) {
            LastChange lc = byId.get(d.getId());
            if (lc != null) lastChanged.put(d.getSlipNo(), lc);
        }
        return new LookupResult(found, missing, lastChanged);
    }

    /** 全量で一度に渡す枚数の上限。超えたら新しい方から切り、truncated で知らせる */
    static final int SNAPSHOT_MAX_SLIPS = 5_000;

    /**
     * @param cursor    この游標から changes を続ければ、全量の後の変更を取りこぼさない
     * @param truncated 期間の伝票が上限を超え、古い方を渡していない
     */
    public record Snapshot(String cursor, List<SlipDTO> slips, boolean truncated) {}

    /**
     * 新しい端末の初回・{@code resetRequired} のときの全量（伝票日 from〜to・両端を含む・作廃も状態つき・テストは除く）。
     *
     * <p>🔴 <b>游標を先に取ってから伝票を読む。</b>逆にすると、読んだ後・游標を取る前に commit した変更が
     * 全量にも changes にも出ない。先に取れば、その後の変更は必ず changes に出る（全量と重なるのは害が無い）。</p>
     */
    @Transactional(readOnly = true)
    public Snapshot snapshot(LocalDate from, LocalDate to) {
        if (from == null || to == null) throw new IllegalArgumentException("from と to が必要です");
        if (to.isBefore(from)) throw new IllegalArgumentException("to は from 以降にしてください");
        if (java.time.temporal.ChronoUnit.DAYS.between(from, to) + 1 > SNAPSHOT_MAX_DAYS) {
            throw new IllegalArgumentException("全量は " + SNAPSHOT_MAX_DAYS + " 日までです");
        }
        String cursor = jdbc.queryForObject("SELECT pg_snapshot_xmin(pg_current_snapshot())::text", String.class) + ".0";
        List<Integer> nos = jdbc.queryForList(
                "SELECT slip_no FROM slips WHERE transaction_date >= ? AND transaction_date < ? "
                        + "AND slip_no IS NOT NULL AND COALESCE(is_test, FALSE) = FALSE "
                        + "ORDER BY transaction_date DESC, id DESC LIMIT ?",
                Integer.class, from.atStartOfDay(), to.plusDays(1).atStartOfDay(), SNAPSHOT_MAX_SLIPS + 1);
        boolean truncated = nos.size() > SNAPSHOT_MAX_SLIPS;
        if (truncated) nos = nos.subList(0, SNAPSHOT_MAX_SLIPS);
        List<SlipDTO> slips = new ArrayList<>();
        for (int i = 0; i < nos.size(); i += CHANGES_PAGE) {
            slips.addAll(slipService.getBySlipNos(nos.subList(i, Math.min(nos.size(), i + CHANGES_PAGE))));
        }
        return new Snapshot(cursor, slips, truncated);
    }

    /**
     * @param provisionalConflict 仮番の伝票だけ: 同じ仮番で clientId の違う、先に在った伝票（slipNo・deviceId）。
     *                            空でなければ要確認（伝票は作った）。番号の伝票・再送では空
     */
    public record CreateResult(SlipDTO slip, boolean duplicate, List<Map<String, Object>> provisionalConflict,
                               List<SlipDTO> slips) {
        public CreateResult(SlipDTO slip, boolean duplicate) { this(slip, duplicate, List.of(), List.of(slip)); }
        public CreateResult(SlipDTO slip, boolean duplicate, List<Map<String, Object>> provisionalConflict) {
            this(slip, duplicate, provisionalConflict, List.of(slip));
        }
    }

    /** Excel の要求の形が違う（400）。{@code code} は加载项が分岐に使う */
    public static class ExcelBadRequestException extends RuntimeException {
        private final String code;
        /** 続き伝票の枚数の食い違い: 正しい枚数（それ以外は null） */
        private final Integer expected;
        public ExcelBadRequestException(String code, String message) { this(code, message, null); }
        public ExcelBadRequestException(String code, String message, Integer expected) {
            super(message); this.code = code; this.expected = expected;
        }
        public String getCode() { return code; }
        public Integer getExpected() { return expected; }
    }

    static final int PROVISIONAL_NO_MAX = 40;

    /** 仮番の照合形: 前後の空白を落として大文字。「仮-」で始まり、その後ろが在り、40 字以内 */
    static String normalizeProvisionalNo(String raw) {
        String v = raw == null ? "" : raw.strip().toUpperCase(java.util.Locale.ROOT);
        if (!v.startsWith("仮-") || v.length() <= 2 || v.length() > PROVISIONAL_NO_MAX) {
            throw new ExcelBadRequestException("PROVISIONAL_NO_INVALID",
                    "仮番は「仮-」で始まる " + PROVISIONAL_NO_MAX + " 字以内にしてください");
        }
        return v;
    }

    /**
     * 仮番の伝票（断網中に開いた伝票の来網後の補発）: 正式番号は Web と同じ序列から枚ごとに振る。
     * 🔴 同じ仮番の伝票が既に在っても<b>断らない</b>（断線中の紙は刷られている・1 枚も落とさない）。
     * 撞いた全部に要確認を立て、先の伝票は版を上げて Excel の changes に出す。
     */
    private CreateResult createProvisional(String key, String provisional, String device,
                                           CreateSlipRequest slip, String operatorName, List<Integer> plan) {
        // 同じ仮番を同時に 2 本送られても互いを見落とさない（clientId の鎖の後に取る＝順序は常に同じ）
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 433))", provisional);
        prepareForServerCalculation(slip);
        slip.setClientRequestKey(null);
        if (slip.getOperatorName() == null || slip.getOperatorName().isBlank()) slip.setOperatorName(operatorName);
        slip.setSource("EXCEL_V4");

        // 仮番は紙と同じ: 1 枚目＝基号・n 枚目＝「基号-n」（tagProvisional・撞号は 1 枚目どうしで見る）
        long rootId = createSheets(key, slip, plan);
        return groupResult(rootId, false, tagProvisional(rootId, provisional, device, false));
    }

    /** 束の枚（1 枚目＋続き・作った順・作廃を除く）を select する条件。? は 1 枚目の id を 2 回 */
    private static final String GROUP_OF = "(id = ? OR (continuation_of_slip_id = ? AND status <> 'VOID'))";

    /**
     * 束の全枚に仮番を記し、同じ仮番の別の束（clientId 違い）が在れば両方の全枚に要確認を立てる
     * （先の束は版を上げて Excel の changes に出す）。
     * 仮番は紙と同じ: 1 枚目＝基号・n 枚目（n≥2）＝「基号-n」（面板は基号を 1 つだけ送り、紙に枝番を刷る）。
     * 客がどの枚の紙を持って来ても完全一致で引ける（末尾の数字を落として探すと「仮-…-01」の手書き形を取り違える）。
     * 撞号は 1 枚目どうし（基号）で見る。
     *
     * @param bumpOwn 既に在る伝票へ後から記すとき true（その束も版を上げて Excel に届ける）
     * @return 撞いた先の伝票（slipNo・deviceId）。無ければ空
     */
    private List<Map<String, Object>> tagProvisional(long rootId, String provisional, String device, boolean bumpOwn) {
        List<Map<String, Object>> others = jdbc.queryForList(
                "SELECT slip_no AS \"slipNo\", excel_device_id AS \"deviceId\" FROM slips "
                        + "WHERE excel_provisional_no = ? AND id <> ? AND continuation_of_slip_id IS NULL ORDER BY id",
                provisional, rootId);
        jdbc.update("UPDATE slips s SET excel_provisional_no = CASE WHEN g.n = 1 THEN ? ELSE ? || '-' || g.n END, "
                        + "excel_device_id = COALESCE(?, s.excel_device_id), excel_provisional_conflict = ?"
                        + (bumpOwn ? ", version = COALESCE(s.version, 0) + 1" : "")
                        + " FROM (SELECT id, row_number() OVER (ORDER BY (id <> ?), id) AS n FROM slips WHERE " + GROUP_OF
                        + ") g WHERE s.id = g.id",
                provisional, provisional, device, !others.isEmpty(), rootId, rootId, rootId);
        if (!others.isEmpty()) {
            jdbc.update("UPDATE slips SET excel_provisional_conflict = TRUE, version = COALESCE(version, 0) + 1 "
                    + "WHERE NOT excel_provisional_conflict AND id <> ? AND (continuation_of_slip_id IS DISTINCT FROM ?) "
                    + "AND (id IN (SELECT id FROM slips WHERE excel_provisional_no = ? AND continuation_of_slip_id IS NULL) "
                    + "OR continuation_of_slip_id IN (SELECT id FROM slips WHERE excel_provisional_no = ? "
                    + "AND continuation_of_slip_id IS NULL))",
                    rootId, rootId, provisional, provisional);
            log.warn("Excel 仮番の撞号（要確認）: {} → 伝票 id {}・先の伝票 {}", provisional, rootId, others);
        }
        return others;
    }

    /**
     * 有網の開単: 番号は Web の開単と同じ序列（{@code slip_no_seq}）から枚ごとに振る＝開単の順に並ぶ。
     * 冪等は呼び出し側の clientId の鎖で済んでいる（同じ clientId が仮番を付けて送り直しても先の伝票を返す）。
     */
    private CreateResult createOnline(String key, CreateSlipRequest slip, String operatorName, List<Integer> plan) {
        prepareForServerCalculation(slip);
        slip.setClientRequestKey(null);
        if (slip.getOperatorName() == null || slip.getOperatorName().isBlank()) slip.setOperatorName(operatorName);
        slip.setSource("EXCEL_V4");
        long rootId = createSheets(key, slip, plan);
        return groupResult(rootId, false, List.of());
    }

    /**
     * 行を {@link SlipContinuationPlan#split} の切り方で枚に分け、1 枚ずつ作る（同じ取引の中・どれか落ちれば全部戻る）。
     * 2 枚目からは Web の続き伝票と同じく {@code continuation_of_slip_id}＝1 枚目（印刷の束・n/N はここを見る）。
     * 冪等の鍵は 1 枚目＝clientId・k 枚目＝clientId#k。
     * 🔴 番号は<b>全枚の検証が通ってから</b>採る（Web の B3 と同じ: nextval は取引を戻しても戻らない。
     * 先に採ると、どこかの行の打ち間違いで落ちた束の番号が全部永久欠番になる）。
     *
     * @return 1 枚目の id
     */
    private long createSheets(String key, CreateSlipRequest slip, List<Integer> plan) {
        List<CreateSlipRequest.CreateSlipItemRequest> all =
                slip.getItems() == null ? new ArrayList<>() : new ArrayList<>(slip.getItems());
        slip.setSlipNo(null);
        List<SlipService.PreparedVbaSlip> sheets = new ArrayList<>();
        int from = 0;
        for (int k = 0; k < plan.size(); k++) {
            int size = plan.get(k);
            slip.setItems(new ArrayList<>(all.subList(from, from + size)));
            from += size;
            sheets.add(slipService.prepareFromVba(slip, true, true));
        }
        slip.setItems(all);
        Long rootId = null;
        for (int k = 0; k < sheets.size(); k++) {
            SlipDTO created = slipService.insertPreparedFromVba(sheets.get(k), slipService.allocateSlipNoForExcelBlock());
            if (rootId == null) {
                rootId = created.getId();
                jdbc.update("UPDATE slips SET client_request_key = ? WHERE id = ?", key, rootId);
            } else {
                jdbc.update("UPDATE slips SET client_request_key = ?, continuation_of_slip_id = ? WHERE id = ?",
                        key + "#" + (k + 1), rootId, created.getId());
            }
        }
        return rootId;
    }

    /** 1 枚目と、それに繋がる続き（作った順・行が減って作廃した枚は除く）。束でなければ 1 枚だけ */
    private CreateResult groupResult(long rootId, boolean duplicate, List<Map<String, Object>> conflict) {
        List<SlipDTO> slips = new ArrayList<>();
        slips.add(slipService.getById(rootId));
        for (Long id : jdbc.queryForList("SELECT id FROM slips WHERE continuation_of_slip_id = ? "
                + "AND status <> 'VOID' ORDER BY id", Long.class, rootId)) {
            slips.add(slipService.getById(id));
        }
        return new CreateResult(slips.get(0), duplicate, conflict, slips);
    }

    /** 行数から枚数の切り方（0 行は 1 枚＝従来どおり後段の検証に任せる） */
    static List<Integer> sheetPlan(CreateSlipRequest slip) {
        int rows = slip.getItems() == null ? 0 : slip.getItems().size();
        List<Integer> plan = SlipContinuationPlan.split(rows);
        return plan.isEmpty() ? List.of(rows) : plan;
    }

    /** 仮番で引く（完全一致・大小と前後の空白は無視）。撞号なら複数枚。作廃も状態つきで返す */
    @Transactional(readOnly = true)
    public List<SlipDTO> findByProvisionalNo(String raw) {
        String v = raw == null ? "" : raw.strip().toUpperCase(java.util.Locale.ROOT);
        if (v.isEmpty()) return List.of();
        List<Integer> nos = jdbc.queryForList(
                "SELECT slip_no FROM slips WHERE excel_provisional_no = ? AND slip_no IS NOT NULL ORDER BY id",
                Integer.class, v);
        return nos.isEmpty() ? List.of() : slipService.getBySlipNos(nos);
    }

    /**
     * Excel の新規伝票。{@code clientId} は Excel が伝票ごとに作る UUID —— 同じ clientId の再送は
     * 1 枚目をそのまま返す（断線中に刷った伝票の補発で 2 枚にしない）。
     *
     * <p>番号はサーバーだけが振る（大王 11-18「断网一律用临时号」: Excel は番号を事前に押さえない）。
     * 有網は {@code slip.slipNo=null}、断網中に開いた伝票の補発は {@code provisionalNo}。どちらも Web と同じ序列から
     * 枚ごとに取る。Excel が番号を付けて来たら 400。中身は VBA 互換の作成経路
     * {@link SlipService#createFromVba}（受付の門を通らない・状態は Web の保存後と同じ SAVED・証件は「Excel経由・未確認」＝
     * 裁定「Excel 单先开单、证件事后在 Web 补」）へ渡す。ただし Excel の正味・金額は捨て、
     * 後端の口径で算出し直す。通知はここでは送らない（呼び出し側が commit 後に送る）。</p>
     */
    public CreateResult createSlip(String clientId, CreateSlipRequest slip, String operatorName) {
        return createSlip(clientId, slip, operatorName, null, null);
    }

    /**
     * @param provisionalNo 断網中に付けた仮番（{@code slip.slipNo} は null で送る）。正式番号はサーバーが振る
     * @param deviceId      仮番を付けた端末（撞号のとき「誰と撞いたか」を返すため・任意）
     */
    public CreateResult createSlip(String clientId, CreateSlipRequest slip, String operatorName,
                                   String provisionalNo, String deviceId) {
        return createSlip(clientId, slip, operatorName, provisionalNo, deviceId, null, null);
    }

    /** 本地印刷の時刻が「今」より先へずれてよい幅（端末の時計のずれ） */
    static final java.time.Duration LOCAL_PRINT_CLOCK_SKEW = java.time.Duration.ofMinutes(10);

    /**
     * @param printedLocally  断線中に店の Excel で既に刷った（＝紙が出て金も払った）伝票の補発なら true。
     *                        全枚を Web の mark-printed と同じ経路で印刷済にし、printed_at は {@code localPrintedAt}
     *                        （当日の「未記入」一覧に入る）。省略・false は Web の保存と同じ SAVED（既定で印刷済にしない）
     * @param localPrintedAt  本地で刷った時刻（JST の壁時計）。{@code printedLocally=true} のときだけ・必須
     */
    public CreateResult createSlip(String clientId, CreateSlipRequest slip, String operatorName,
                                   String provisionalNo, String deviceId,
                                   Boolean printedLocally, LocalDateTime localPrintedAt) {
        boolean local = Boolean.TRUE.equals(printedLocally);
        if (local && localPrintedAt == null) {
            throw new ExcelBadRequestException("LOCAL_PRINTED_AT_REQUIRED",
                    "本地で印刷した伝票は印刷した時刻（localPrintedAt）を送ってください");
        }
        if (!local && localPrintedAt != null) {
            throw new ExcelBadRequestException("LOCAL_PRINTED_AT_WITHOUT_FLAG",
                    "localPrintedAt は printedLocally=true のときだけ送ってください");
        }
        if (local && localPrintedAt.isAfter(LocalDateTime.now(JstBusinessDate.ZONE).plus(LOCAL_PRINT_CLOCK_SKEW))) {
            throw new ExcelBadRequestException("LOCAL_PRINTED_AT_FUTURE",
                    "印刷した時刻が未来です（端末の時計を確かめてください）: " + localPrintedAt);
        }
        CreateResult r = createSlipInternal(clientId, slip, operatorName, provisionalNo, deviceId);
        if (!local) return r;
        // 再送でも、先に届いた束がまだ未印刷なら印刷済にする（A 予審②・11-19）:
        // 有網の新規が届いた後に応答だけ落ちる → 面板は断網扱いで本地で刷る（紙が出て金も払った）→ 仮番＋printedLocally で送り直す。
        // 先の 1 回目は有網の新規＝SAVED なので、ここで止めると紙は出ているのに系統は未印刷のまま。
        // 既に印刷済（先の補発・Web の印刷）や作廃の枚には触らない＝何度送っても 1 回だけ記す
        boolean changed = false;
        for (SlipDTO sheet : r.slips()) {
            if (!"SAVED".equals(sheet.getStatus())) continue;
            slipService.markAsPrinted(sheet.getId(), null);
            jdbc.update("UPDATE slips SET printed_at = ? WHERE id = ?", localPrintedAt, sheet.getId());
            changed = true;
        }
        if (!changed) return r;
        return groupResult(r.slip().getId(), r.duplicate(), r.provisionalConflict());
    }

    private CreateResult createSlipInternal(String clientId, CreateSlipRequest slip, String operatorName,
                                            String provisionalNo, String deviceId) {
        String key = requireClientKey(clientId);
        if (slip == null) throw new IllegalArgumentException("slip が必要です");
        String provisional = null;
        if (provisionalNo != null && !provisionalNo.isBlank()) {
            if (slip.getSlipNo() != null) {
                throw new ExcelBadRequestException("PROVISIONAL_NO_WITH_SLIP_NO",
                        "仮番と伝票番号は同時に送れません（仮番の伝票は slipNo を空にしてください）");
            }
            provisional = normalizeProvisionalNo(provisionalNo);
        } else if (slip.getSlipNo() != null) {
            throw new ExcelBadRequestException("SLIP_NO_NOT_ALLOWED",
                    "伝票番号はサーバーが振ります。slipNo を空にして送ってください（断網中の伝票は仮番で）");
        }
        // 7 行を超えたら Web と同じ切り方で続き伝票にする（大王 2026-11-17 問答卡・切り方は 09-23 裁定）。番号は枚ごとにサーバーが振る
        List<Integer> plan = sheetPlan(slip);
        String device = deviceId == null || deviceId.isBlank() ? null : requireDevice(deviceId);
        markExcelSource();
        jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 431))", key);

        Integer existingId = firstId(jdbc.queryForList(
                "SELECT id FROM slips WHERE client_request_key = ?", Long.class, key));
        if (existingId != null) {
            // 有網で届いていたのに面板が timeout とみなし、同じ clientId を仮番付きで送り直した: 1 枚のまま、仮番をその伝票に記す
            List<Map<String, Object>> conflict = List.of();
            if (provisional != null) {
                jdbc.queryForList("SELECT pg_advisory_xact_lock(hashtextextended(?, 433))", provisional);
                String had = jdbc.queryForObject("SELECT excel_provisional_no FROM slips WHERE id = ?",
                        String.class, existingId.longValue());
                if (had == null) {
                    conflict = tagProvisional(existingId.longValue(), provisional, device, true);
                } else if (!had.equals(provisional)) {
                    // 同じ伝票に別の仮番の紙が出た疑い: 先の仮番は上書きしない・要確認を立てて Excel の changes に出す
                    jdbc.update("UPDATE slips SET excel_provisional_conflict = TRUE, version = COALESCE(version, 0) + 1 "
                            + "WHERE " + GROUP_OF + " AND NOT excel_provisional_conflict",
                            existingId.longValue(), existingId.longValue());
                    conflict = jdbc.queryForList("SELECT slip_no AS \"slipNo\", excel_device_id AS \"deviceId\", "
                            + "excel_provisional_no AS \"provisionalNo\" FROM slips WHERE id = ?", existingId.longValue());
                    log.warn("Excel 仮番の食い違い（要確認）: clientId {} の伝票 id {} は {}・今回 {}",
                            clientId, existingId, had, provisional);
                }
            }
            return groupResult(existingId.longValue(), true, conflict);
        }
        if (provisional != null) return createProvisional(key, provisional, device, slip, operatorName, plan);
        return createOnline(key, slip, operatorName, plan);
    }

    /** baseVersion が今の版と食い違う。409 で今の伝票と差分を返す */
    public static class ExcelSlipConflictException extends RuntimeException {
        private final SlipDTO server;
        private final List<Map<String, Object>> diff;
        /** 最後に変えた人の表示名と時刻（slip_audit_log の最新行・無ければ null）。弾窓の「誰がいつ」 */
        private final String changedBy;
        private final java.time.LocalDateTime changedAt;
        /**
         * 最後に伝票を書いたのはどちら側か: {@code WEB}（Web の画面・Web の API）／{@code EXCEL}（{@code /excel/*}）。
         * {@code /excel/changes} の {@code source} と同じ値・同じ出どころ（{@code sync_changes} のこの伝票の最新行）。
         * 30 日の消去で行が残っていなければ null（面板は「Web でも直されています」に戻す）
         */
        private final String changedVia;
        public ExcelSlipConflictException(SlipDTO server, List<Map<String, Object>> diff) {
            this(server, diff, null, null, null);
        }
        public ExcelSlipConflictException(SlipDTO server, List<Map<String, Object>> diff,
                                          String changedBy, java.time.LocalDateTime changedAt, String changedVia) {
            super("この伝票は別の端末で変更されています（版 " + server.getVersion() + "）");
            this.server = server; this.diff = diff; this.changedBy = changedBy; this.changedAt = changedAt;
            this.changedVia = changedVia;
        }
        public SlipDTO getServer() { return server; }
        public List<Map<String, Object>> getDiff() { return diff; }
        public String getChangedBy() { return changedBy; }
        public java.time.LocalDateTime getChangedAt() { return changedAt; }
        public String getChangedVia() { return changedVia; }
    }

    /**
     * Excel からの修正。{@code baseVersion} は Excel が伝票を開いたときの版。
     *
     * <ul>
     *   <li>一致 → Web と同じ経路で直す（印刷済なら「編集に戻す→保存→印刷済」を 1 取引で。
     *       印刷済・記入済・作廃の門は {@link SlipService#update} がそのまま効く＝Excel で直せる範囲は Web と同じ）</li>
     *   <li>不一致・force なし → 409（今の伝票 + 差分）。何も書かない</li>
     *   <li>不一致・force あり → 操作員が差分を見て「用我的」を選んだ。監査に誰が・どの欄を上書きしたかを残して直す</li>
     * </ul>
     */
    public SlipDTO updateSlip(Integer slipNo, Integer baseVersion, boolean force,
                              CreateSlipRequest slip, String operatorName) {
        return updateGroup(slipNo, baseVersion, force, slip, operatorName).slip();
    }

    /** 修正の結果。{@code slip}＝1 枚目・{@code slips}＝束の全枚（作った順）・{@code voided}＝行が減って作廃した番号 */
    public record UpdateResult(SlipDTO slip, List<SlipDTO> slips, List<Integer> voided) {}

    /** 行が減って要らなくなった続き伝票のどれかが紙に出ている。1 枚も直さずに 409（Web と同じく Web で作廃してもらう） */
    public static class ContinuationPrintedException extends RuntimeException {
        private final List<Integer> slipNos;
        public ContinuationPrintedException(List<Integer> slipNos) {
            super("印刷済みの続き伝票（No." + slipNos.stream().map(String::valueOf)
                    .collect(java.util.stream.Collectors.joining("、No.")) + "）があるため、行を減らせません。"
                    + "Web で作廃してから直してください");
            this.slipNos = List.copyOf(slipNos);
        }
        public List<Integer> getSlipNos() { return slipNos; }
    }

    /** Web の続き伝票の作廃理由と同じ（i18n ja-JP の slip.continuation.voidReason） */
    static final String CONTINUATION_VOID_REASON = "続き伝票の行が減ったため";

    /**
     * 束ごとの修正（Web の continuationSave と同じ）。1 枚目の番号へ束の全行を送る。
     * <ul>
     *   <li>行は新規と同じ {@link SlipContinuationPlan#split} で切り直し、在る枚は更新・足りない枚はサーバーが番号を振って作る（SAVED）</li>
     *   <li>減って要らなくなった枚は作廃（番号は戻さない）。🔴 そのどれかが紙に出ていれば 1 枚も直さず 409 —— サーバーは自動で作廃しない</li>
     *   <li>版は 1 枚目で照合（続きは同じ取引の中で握る）。続き伝票の番号へ直接送った修正は、その 1 枚だけ（7 行まで）</li>
     * </ul>
     */
    public UpdateResult updateGroup(Integer slipNo, Integer baseVersion, boolean force,
                                    CreateSlipRequest slip, String operatorName) {
        if (baseVersion == null) throw new IllegalArgumentException("baseVersion が必要です");
        if (slip == null) throw new IllegalArgumentException("slip が必要です");
        markExcelSource();
        Long id = firstLong(jdbc.queryForList("SELECT id FROM slips WHERE slip_no = ? FOR UPDATE", Long.class, slipNo));
        if (id == null) throw new ResourceNotFoundException("伝票が見つかりません: No." + slipNo);
        boolean isContinuation = jdbc.queryForObject(
                "SELECT continuation_of_slip_id IS NOT NULL FROM slips WHERE id = ?", Boolean.class, id);
        List<Long> members = new ArrayList<>(List.of(id));
        if (!isContinuation) {
            members.addAll(jdbc.queryForList("SELECT id FROM slips WHERE continuation_of_slip_id = ? "
                    + "AND status <> 'VOID' ORDER BY id FOR UPDATE", Long.class, id));
        }
        int rows = slip.getItems() == null ? 0 : slip.getItems().size();
        // 続き伝票へ直接・束でない 1 枚は従来どおり 7 行まで（超えた修正は黙って切らずに断る）
        if (isContinuation && rows > SlipService.MAX_ITEMS_PER_SLIP) {
            throw new ExcelBadRequestException("TOO_MANY_ITEMS", "1 枚の伝票は " + SlipService.MAX_ITEMS_PER_SLIP
                    + " 行までです（" + rows + " 行あります）。続き伝票は 1 枚目の番号で束ごと直してください");
        }
        List<Integer> plan = isContinuation ? List.of(rows) : sheetPlan(slip);
        int have = members.size(), want = plan.size();

        SlipDTO current = slipService.getById(id);
        if (!Objects.equals(baseVersion, current.getVersion())) {
            List<Map<String, Object>> diff = diff(slip, current);
            if (!force) {
                // 誰が・いつ＝監査の最新行、どちら側＝触発器の変更行の最新（lookup の lastChanged と同じ・伝票は FOR UPDATE で握っている）
                LastChange lc = lastChanges(List.of(id)).get(id);
                throw new ExcelSlipConflictException(current, diff,
                        lc == null ? null : lc.changedBy(), lc == null ? null : lc.changedAt(),
                        lc == null ? null : lc.changedVia());
            }
        }

        List<Integer> haveNos = new ArrayList<>();
        for (Long m : members) haveNos.add(slipMapper.selectById(m).getSlipNo());
        // 減る枚: 紙に出た枚が 1 枚でもあれば 1 枚も直さない（Web の ContinuationPrintedError・後端の紙の判定は 1 本）
        List<Long> extras = want < have ? members.subList(want, have) : List.of();
        List<Integer> printed = new ArrayList<>();
        for (Long e : extras) {
            Integer no = slipMapper.findSlipNoIfPaperOut(e);
            if (no != null) printed.add(no);
        }
        if (!printed.isEmpty()) throw new ContinuationPrintedException(printed);

        if (!Objects.equals(baseVersion, current.getVersion())) {
            Map<String, Object> data = new LinkedHashMap<>();
            data.put("baseVersion", baseVersion);
            data.put("serverVersion", current.getVersion());
            data.put("overwritten", diff(slip, current));
            slipAuditService.logActionData(slipMapper.selectById(id), "EXCEL_FORCE_OVERWRITE", data, operatorName);
        }

        List<CreateSlipRequest.CreateSlipItemRequest> all =
                slip.getItems() == null ? new ArrayList<>() : new ArrayList<>(slip.getItems());
        String rootKey = jdbc.queryForObject("SELECT client_request_key FROM slips WHERE id = ?", String.class, id);
        int from = 0;
        // 増えた枚: 全部の検証（prepare）が通ってから番号を採る（createSheets と同じ・Web の B3）
        List<SlipService.PreparedVbaSlip> added = new ArrayList<>();
        for (int k = 0; k < want; k++) {
            List<CreateSlipRequest.CreateSlipItemRequest> part = new ArrayList<>(all.subList(from, from + plan.get(k)));
            from += plan.get(k);
            if (k < have) {
                // 明細 id はその枚の物だけ（前の枚から移ってきた行の id を送ると別の伝票の明細を指す・Web と同じ）
                java.util.Set<Long> own = new java.util.HashSet<>();
                slipService.getById(members.get(k)).getItems().forEach(it -> own.add(it.getId()));
                for (var it : part) if (it.getItemId() != null && !own.contains(it.getItemId())) it.setItemId(null);
                slip.setItems(part);
                updateOne(members.get(k), slip, operatorName);
            } else {
                for (var it : part) it.setItemId(null);
                slip.setItems(part);
                prepareForServerCalculation(slip);
                slip.setSlipNo(null);
                slip.setVersion(null);
                slip.setClientRequestKey(null);
                if (slip.getOperatorName() == null || slip.getOperatorName().isBlank()) slip.setOperatorName(operatorName);
                slip.setSource("EXCEL_V4");
                added.add(slipService.prepareFromVba(slip, true, true));
            }
        }
        for (int a = 0; a < added.size(); a++) {
            int k = have + a;
            // 増えた枚の番号は Web と同じ序列から（作廃した枚の番号は使い回さない）
            SlipDTO created = slipService.insertPreparedFromVba(added.get(a), slipService.allocateSlipNoForExcelBlock());
            // 鍵は「k 枚目＠番号」—— 前に減らして作廃した k 枚目が clientId#k を持ったまま残っている
            jdbc.update("UPDATE slips SET client_request_key = ?, continuation_of_slip_id = ? WHERE id = ?",
                    rootKey == null ? null : rootKey + "#" + (k + 1) + "@" + created.getSlipNo(), id, created.getId());
        }
        slip.setItems(all);
        List<Integer> voided = new ArrayList<>();
        for (int k = want; k < have; k++) {
            slipService.deleteUnprinted(members.get(k), CONTINUATION_VOID_REASON, operatorName);
            voided.add(haveNos.get(k));
        }
        CreateResult group = isContinuation
                ? new CreateResult(slipService.getById(id), false)
                : groupResult(id, false, List.of());
        return new UpdateResult(group.slip(), group.slips(), voided);
    }

    /** 1 枚の修正（版の照合は済んでいる）。印刷済なら Web の「編集に戻す→保存→印刷済」を 1 取引で */
    private SlipDTO updateOne(Long id, CreateSlipRequest slip, String operatorName) {
        SlipDTO current = slipService.getById(id);
        current = applyAfterTheFactCorrections(id, current, slip, operatorName);
        prepareForServerCalculation(slip);
        if (current.getStatus() != null && AFTER_THE_FACT_STATUSES.contains(current.getStatus())
                && contentDiff(slip, current).isEmpty()) {
            return current;  // 支払方法・売買だけの修正。中身は触らない（記入済でも止めない）
        }
        slip.setSlipNo(null);
        slip.setClientRequestKey(null);
        boolean wasPrinted = "PRINTED".equals(current.getStatus());
        if (wasPrinted) slipService.cancelPrint(id);
        slip.setVersion(slipMapper.selectById(id).getVersion());
        slipService.updateFromExcel(id, slip);
        if (wasPrinted) slipService.markAsPrinted(id, null);
        return slipService.getById(id);
    }

    // ================================================================
    // 3) 手元名簿（断網中に別の車号から客を引く）
    // ================================================================

    /** 伝票で使った車号 × 客（1 組 1 行） */
    public record PlateUse(String plateNo, long customerId) {}

    /** 手元名簿は全件をまとめて渡す。多すぎる時は新しい組から（端末の名簿の大きさの上限） */
    static final int PLATE_ROSTER_LIMIT = 20_000;

    /**
     * 伝票で使った車号 × 客（档案の車号と違う車＝法人の 2 台目・換車も）。Excel の手元名簿に足し、
     * 断網中でも別の車号から客が引けるようにする（オンラインの車号検索 findSlipPlateUsers と同じ根拠）。
     * 作廃・テスト・0 号は除く（CustomerMapper.findSlipPlateUses と同じ条件）。読むだけ。
     */
    @Transactional(readOnly = true)
    public List<PlateUse> plateRoster() {
        return jdbc.query("SELECT plate_no, customer_id FROM slips WHERE customer_id IS NOT NULL "
                        + "AND COALESCE(status,'SAVED') != 'VOID' AND COALESCE(is_test, FALSE) = FALSE "
                        + "AND plate_no IS NOT NULL AND plate_no != '' AND plate_no != '0' "
                        + "GROUP BY plate_no, customer_id ORDER BY MAX(transaction_date) DESC NULLS LAST, MAX(id) DESC "
                        + "LIMIT " + PLATE_ROSTER_LIMIT,
                (rs, i) -> new PlateUse(rs.getString(1).trim(), rs.getLong(2)));
    }

    // ================================================================
    // 4) 日統計 —— Web の統計画面と同じ集計をそのまま返す（口径を二つ持たない）
    // ================================================================

    @Transactional(readOnly = true)
    public List<Map<String, Object>> dailyStats(LocalDate date) {
        return statisticsService.getDailyStatistics(date);
    }

    // ================================================================
    // 内部
    // ================================================================

    /** この取引で書く変更行の source を EXCEL にする（触発器が読む・取引の終わりで消える） */
    private void markExcelSource() {
        jdbc.queryForList("SELECT set_config('app.sync_source', 'EXCEL', true)");
    }

    /**
     * Excel が送った正味・ダスト引・金額を捨て、後端の {@code SlipLineCalculator} に算出させる。
     * 例外は「金額だけの調整行」（重量群・ダスト率・単価が全部 0 で金額だけ非 0 —— 計算では作れない形）で、
     * これは金額そのものが入力なので残す。
     */
    /** 事後の訂正（裁定 266）を通す状態。この 2 つは Web でも「編集」ではなく事後訂正で支払方法・売買を直す */
    static final java.util.Set<String> AFTER_THE_FACT_STATUSES = java.util.Set.of("PRINTED", "LEDGER_CONFIRMED");

    /**
     * 印刷済・記入済の伝票の売買・支払方法は、Web の事後訂正（裁定 266）と同じ関数で直す ——
     * 伝票の日時は動かさない・出納帳の行は伝票の日・日結済は止めず「結算後の変更」へ・本当の支払記録や
     * 請求書／入金があれば止めて理由を返す（409）・監査に誰が何から何へ。区分を先に（販売は現金だけなので
     * 区分の訂正が支払方法を現金へ直すことがある）、そのあと支払方法。送られなかった欄（null・空）は直さない。
     *
     * @return 訂正後の伝票（訂正が無ければ {@code current} のまま）
     */
    private SlipDTO applyAfterTheFactCorrections(Long id, SlipDTO current, CreateSlipRequest slip, String operator) {
        if (current.getStatus() == null || !AFTER_THE_FACT_STATUSES.contains(current.getStatus())) return current;
        boolean changed = false;
        String wantType = blankToNull(slip.getSlipType());
        if (wantType != null) wantType = wantType.trim().toUpperCase(java.util.Locale.ROOT);
        String curType = "SALE".equals(current.getSlipType()) ? "SALE" : "PURCHASE";
        if (wantType != null && !wantType.equals(curType)) {
            slipService.changeSlipTypeAfterTheFact(id, wantType, null, operator);
            changed = true;
        }
        String wantPay = blankToNull(slip.getPaymentMethod());
        SlipDTO now = changed ? slipService.getById(id) : current;
        String curPay = blankToNull(now.getPaymentMethod()) == null ? "CASH" : now.getPaymentMethod();
        if (wantPay != null && !wantPay.equals(curPay)) {
            slipService.changePaymentMethodAfterTheFact(id, wantPay, null, operator);
            changed = true;
        }
        return changed ? slipService.getById(id) : current;
    }

    private static String blankToNull(String v) { return v == null || v.isBlank() ? null : v; }

    /**
     * 支払方法・売買を除いた中身の差（事後訂正のあとに「まだ直すものがあるか」）。
     * Excel が送らなかった顧客 ID・品目 ID（null）は「変えたい」ではないので数えない（名前で引き当てる）。
     */
    static List<Map<String, Object>> contentDiff(CreateSlipRequest excel, SlipDTO server) {
        List<Map<String, Object>> out = new ArrayList<>();
        for (var r : diff(excel, server)) {
            Object f = r.get("field");
            if ("slipType".equals(f) || "paymentMethod".equals(f)) continue;
            if (r.get("excel") == null && ("customerId".equals(f) || String.valueOf(f).endsWith(".productId"))) continue;
            out.add(r);
        }
        return out;
    }

    static void prepareForServerCalculation(CreateSlipRequest slip) {
        if (slip.getItems() == null) return;
        for (var item : slip.getItems()) {
            if (isManualAmountLine(item)) {
                item.setNetWeight(BigDecimal.ZERO);
                continue;
            }
            item.setNetWeight(null);
            item.setDustDeduction(null);
            item.setAmount(null);
        }
    }

    static boolean isManualAmountLine(CreateSlipRequest.CreateSlipItemRequest i) {
        return zero(i.getGrossWeight()) && zero(i.getEmptyWeight()) && zero(i.getDustRate())
                && zero(i.getWeightDeduction()) && zero(i.getUnitPrice())
                && i.getAmount() != null && i.getAmount().signum() != 0;
    }

    private static boolean zero(BigDecimal v) { return v == null || v.signum() == 0; }

    /** 操作員に見せる差分: 欄・Excel の値・系統の値。明細は行ごと（行番号・欄） */
    static List<Map<String, Object>> diff(CreateSlipRequest excel, SlipDTO server) {
        List<Map<String, Object>> out = new ArrayList<>();
        cmp(out, "customerId", excel.getCustomerId(), server.getCustomerId());
        cmp(out, "customerName", excel.getCustomerName(), server.getCustomerName());
        cmp(out, "plateNo", excel.getPlateNo(), server.getPlateNo());
        cmp(out, "region", excel.getRegion(), server.getRegion());
        cmp(out, "plateRegion", excel.getPlateRegion(), server.getPlateRegion());
        cmp(out, "plateClass", excel.getPlateClass(), server.getPlateClass());
        cmp(out, "plateKana", excel.getPlateKana(), server.getPlateKana());
        cmp(out, "operatorName", excel.getOperatorName(), server.getOperatorName());
        cmp(out, "remarks", excel.getRemarks(), server.getRemarks());
        cmp(out, "slipType", excel.getSlipType(), server.getSlipType());
        cmp(out, "paymentMethod", excel.getPaymentMethod(), server.getPaymentMethod());
        List<CreateSlipRequest.CreateSlipItemRequest> ex = excel.getItems() == null ? List.of() : excel.getItems();
        List<SlipItemDTO> sv = server.getItems() == null ? List.of() : server.getItems();
        if (ex.size() != sv.size()) cmp(out, "items.length", ex.size(), sv.size());
        for (int i = 0; i < Math.max(ex.size(), sv.size()); i++) {
            String p = "items[" + (i + 1) + "].";
            var e = i < ex.size() ? ex.get(i) : null;
            var s = i < sv.size() ? sv.get(i) : null;
            if (e == null || s == null) {
                cmp(out, p + "line", e == null ? null : "あり", s == null ? null : "あり");
                continue;
            }
            cmp(out, p + "productId", e.getProductId(), s.getProductId());
            cmp(out, p + "productName", e.getProductName(), s.getProductName());
            cmp(out, p + "grossWeight", e.getGrossWeight(), s.getGrossWeight());
            cmp(out, p + "emptyWeight", e.getEmptyWeight(), s.getEmptyWeight());
            cmp(out, p + "dustRate", e.getDustRate(), s.getDustRate());
            cmp(out, p + "weightDeduction", e.getWeightDeduction(), s.getWeightDeduction());
            cmp(out, p + "unitPrice", e.getUnitPrice(), s.getUnitPrice());
            // 計算の結果は Excel が送ったときだけ比べる（送らなければ服務器が計算するので食い違いではない）
            if (e.getNetWeight() != null) cmp(out, p + "netWeight", e.getNetWeight(), s.getNetWeight());
            if (e.getDustDeduction() != null) cmp(out, p + "dustDeduction", e.getDustDeduction(), s.getDustDeduction());
            if (e.getAmount() != null) cmp(out, p + "amount", e.getAmount(), s.getAmount());
        }
        // 品目金額の合計（税・控除の前）。税込の合計と税は server.totalAmount / server.taxAmount に在る。
        // Excel が 1 行でも金額を送らなければ合計は比べない（片側だけの合計は偽の差になる）
        if (!ex.isEmpty() && ex.stream().allMatch(i -> i.getAmount() != null)) {
            BigDecimal exSum = ex.stream().map(CreateSlipRequest.CreateSlipItemRequest::getAmount)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            BigDecimal svSum = sv.stream().map(SlipItemDTO::getAmount).filter(Objects::nonNull)
                    .reduce(BigDecimal.ZERO, BigDecimal::add);
            cmp(out, "itemsTotal", exSum, svSum);
        }
        return out;
    }

    private static void cmp(List<Map<String, Object>> out, String field, Object excel, Object server) {
        if (same(excel, server)) return;
        Map<String, Object> row = new LinkedHashMap<>();
        row.put("field", field);
        row.put("excel", excel);
        row.put("server", server);
        out.add(row);
    }

    private static boolean same(Object a, Object b) {
        if (a instanceof BigDecimal x && b instanceof BigDecimal y) return x.compareTo(y) == 0;
        if (a instanceof BigDecimal x && b == null) return x.signum() == 0;
        if (b instanceof BigDecimal y && a == null) return y.signum() == 0;
        if (a instanceof String x && b == null) return x.isBlank();
        if (b instanceof String y && a == null) return y.isBlank();
        return Objects.equals(a, b);
    }

    private static String requireClientKey(String clientId) {
        if (clientId == null || !UUID_RE.matcher(clientId.trim()).matches()) {
            throw new IllegalArgumentException("clientId（UUID）が必要です");
        }
        return KEY_PREFIX + clientId.trim().toLowerCase();
    }

    private static String requireDevice(String deviceId) {
        if (deviceId == null || deviceId.isBlank() || deviceId.length() > 64) {
            throw new IllegalArgumentException("deviceId（64 字以内）が必要です");
        }
        return deviceId.trim();
    }

    private static Integer firstId(List<Long> ids) {
        return ids.isEmpty() ? null : ids.get(0).intValue();
    }

    private static Long firstLong(List<Long> ids) {
        return ids.isEmpty() ? null : ids.get(0);
    }
}
