package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 大秤履歴を探す（裁定 229〔仮番〕・D 稿 v3）。読むだけで何も書かない。
 *
 * <p>読数と伝票の繋がりは<b>事実だけ</b>を言う:</p>
 * <ul>
 *   <li>取り入れの記録があり、伝票の行に同じ値がある → USED</li>
 *   <li>取り入れの記録はあるが、伝票の行の値が違う → EDITED（秤の値と今の値の両方を返す）</li>
 *   <li>取り入れの記録があり、伝票が保存されていない → TAKEN_UNSAVED</li>
 *   <li>取り入れの記録はないが、同じ日の伝票に同じ値がある → GUESS（使ったとは言い切らない・書き戻さない）</li>
 *   <li>同じ回の別の値が取り入れられた → SAME_TRIP／どれでもない → UNUSED／止まらず降りた → PEAK</li>
 * </ul>
 */
@Service
public class ScaleHistoryQueryService {
    public static final int MAX_LIMIT = 500;
    /** 「近い重さ」の幅 */
    public static final BigDecimal NEAR_KG = new BigDecimal("50");
    /** これより短い切れ目は言わない（車が乗って降りられる長さではない） */
    static final Duration GAP_MIN = Duration.ofSeconds(60);
    private static final LocalTime OPEN = LocalTime.of(8, 0);
    /** 代理はふつう 2 秒ごとに送ってくる。これを超えて音がなければ「最終同期」を言う */
    static final Duration SYNC_STALE = Duration.ofMinutes(2);
    static final String TRUCK = "truck";

    public record Query(LocalDate from, LocalDate to, BigDecimal min, BigDecimal max, BigDecimal exact,
                        Integer hourFrom, Integer hourTo, String filter, int limit, int offset) {}
    public record Row(long id, String kind, BigDecimal value, LocalDateTime tripStartedAt, LocalDateTime startedAt,
                      LocalDateTime endedAt, String status, Long slipId, Integer slipNo, String plate, boolean slipVoid,
                      String field, Integer lineNo, BigDecimal slipValue, Integer clockSkewMs, String agentId,
                      /* 取り入れ方（V209）: JUST_LEFT＝車が降りた後に取り入れ。安定・取り入れ無しは null（大秤データ活用 第 1 条〔仮番〕） */
                      String takeMode,
                      /* その読数の時に秤の上にいた車（V231〔仮番〕・大王 11-24）。まだ聞いていない読数・700kg 未満は null */
                      Cam cam,
                      /* 重さの動き（V239〔仮番〕）が在る。無い読数は null＝画面は取りに行かず「ありません」を言える */
                      Boolean curve) {}
    /**
     * カメラが見た車（{@code scale_history_plates} の写し）。{@code state}: SOLID／WEAK／UNPLATED（板なし・叉車など）／
     * UNREAD（待読・杂项に数えない）／AMBIGUOUS／NONE。番号などは SOLID・WEAK のときだけ入る。顧客は持たない（裁定 254）。
     * {@code source}（V235）: YARD＝来場の自動読み／F8＝人が押した看车牌・F8／PREFETCH＝上秤の先読み。記録頁が「F8」「自動」の札に使う
     * （裁定 347〔仮番〕）。{@code lookTakenAt}: 看车牌を撮った時刻（YARD は null）
     */
    public record Cam(String state, String plateNo, String region, String classNo, String kana, boolean full, String vehicleType,
                      String source, LocalDateTime lookTakenAt) {
        boolean solid() {
            return "SOLID".equals(state) && plateNo != null;
        }
    }
    public record DayCount(LocalDate day, int all, int unused, int peak) {}
    public record SearchResult(List<Row> rows, int total, List<Row> nearRows, int nearTotal, int all, int unused, int peak,
                               List<DayCount> byDay) {}
    /** {@code takeMode}: 取り入れ方（V209）。JUST_LEFT＝車が降りた後／UNSTABLE＝揺れ中（安定前）。安定・取り入れ無しは null */
    public record Cell(BigDecimal value, String how, Long readingId, BigDecimal readingValue, LocalDateTime readingAt, String takeMode) {}
    public record SlipLine(long slipId, int slipNo, LocalDateTime at, String plate, boolean isVoid, int lineNo, Cell gross, Cell tare) {}
    public record SlipSearchResult(List<SlipLine> lines, int total, List<LocalDate> days) {}
    public record SlipDetail(boolean found, Integer slipNo, LocalDate day, String plate, boolean isVoid, List<SlipLine> lines, List<Row> readings) {}
    public record Gap(LocalDateTime from, LocalDateTime to, int minutes) {}
    public record TrustDay(LocalDate day, Integer agentCount, int serverCount, int agentRows, List<Gap> gaps, boolean purged) {}
    /** 消された範囲（誰が消したかは出さない）。from が null は「それより前を全部」 */
    public record PurgedRange(LocalDate from, LocalDate to) {}
    public record Trust(LocalDate today, LocalDate recordStart, LocalDateTime lastSync, boolean syncStale, Integer skewMs,
                        int pending, boolean agentKnown, boolean connected, BigDecimal liveValue, List<TrustDay> days,
                        List<PurgedRange> purgedRanges, Long emptyMin) {}

    private final JdbcTemplate jdbc;
    private final ScaleReadingHub hub;

    public ScaleHistoryQueryService(JdbcTemplate jdbc, ScaleReadingHub hub) {
        this.jdbc = jdbc;
        this.hub = hub;
    }

    /** 分類の土台。値の条件は外側に置く: 「同じ回」の判定に、条件で落ちた読数も数えるため */
    private static final String CLASSIFIED = """
            WITH dv AS (
                SELECT DISTINCT CAST(s.transaction_date AS DATE) AS d, x.v
                FROM slips s JOIN slip_items si ON si.slip_id = s.id
                CROSS JOIN LATERAL (VALUES (si.gross_weight), (si.empty_weight)) AS x(v)
                WHERE s.status <> 'VOID' AND x.v > 0
                  AND s.transaction_date >= (SELECT min(started_at) FROM scale_history_events WHERE source = 'truck') - INTERVAL '1 day'
            ), c AS (
                SELECT e.id, e.kind, e.value, e.trip_started_at, e.started_at, e.ended_at, e.clock_skew_ms, e.agent_id,
                       t.id AS take_id, t.taken_value, t.target_field, t.target_row, t.take_mode,
                       COALESCE(t.target_slip_id, l.slip_id) AS slip_id,
                       dv.v IS NOT NULL AS guess,
                       bool_or(t.id IS NOT NULL) OVER (PARTITION BY e.trip_started_at) AS trip_used
                FROM scale_history_events e
                LEFT JOIN LATERAL (
                    SELECT st.* FROM scale_takes st
                    WHERE st.source = e.source AND st.raw_value = e.value AND st.discarded_at IS NULL
                      AND ((st.boot_id = 'hist' AND st.reading_seq = e.id)
                        OR (st.boot_id = e.boot_id AND st.reading_seq = e.reading_seq)
                        OR (st.boot_id <> 'hist' AND st.take_mode <> 'UNSTABLE' AND st.taken_at >= e.started_at - INTERVAL '10 seconds'
                            AND st.taken_at <= COALESCE(e.ended_at, e.started_at + INTERVAL '1 day') + INTERVAL '10 seconds'))
                    ORDER BY st.taken_at DESC LIMIT 1
                ) t ON TRUE
                LEFT JOIN shared_work_slip_links l ON t.channel = 'FIELD' AND t.target_slip_id IS NULL AND l.work_id::text = t.target_ref
                LEFT JOIN dv ON dv.d = CAST(e.started_at AS DATE) AND dv.v = e.value AND e.kind = 'STABLE' AND t.id IS NULL
                WHERE e.source = 'truck'
            ), k AS (
                SELECT c.*, CASE WHEN kind = 'PEAK' THEN 'PEAK' WHEN take_id IS NOT NULL THEN 'TAKEN' WHEN guess THEN 'GUESS'
                                 WHEN trip_used THEN 'SAME_TRIP' ELSE 'UNUSED' END AS st
                FROM c
            )
            """;

    public SearchResult search(Query q) {
        int limit = Math.max(1, Math.min(q.limit() <= 0 ? 200 : q.limit(), MAX_LIMIT));
        List<Object> args = new ArrayList<>();
        StringBuilder where = new StringBuilder(" WHERE TRUE");
        BigDecimal min = q.min();
        BigDecimal max = q.max();
        if (q.exact() != null) {
            min = q.exact().subtract(NEAR_KG);
            max = q.exact().add(NEAR_KG);
        }
        if (min != null) { where.append(" AND value >= ?"); args.add(min); }
        if (max != null) { where.append(" AND value <= ?"); args.add(max); }
        if (q.hourFrom() != null) { where.append(" AND EXTRACT(HOUR FROM started_at) >= ?"); args.add(q.hourFrom()); }
        if (q.hourTo() != null) { where.append(" AND EXTRACT(HOUR FROM started_at) <= ?"); args.add(q.hourTo()); }

        List<DayCount> byDay = jdbc.query(CLASSIFIED + "SELECT CAST(started_at AS DATE) AS d, count(*) AS n, "
                        + "count(*) FILTER (WHERE st = 'UNUSED') AS u, count(*) FILTER (WHERE st = 'PEAK') AS p FROM k"
                        + where + " GROUP BY 1 ORDER BY 1",
                (rs, i) -> new DayCount(rs.getObject("d", LocalDate.class), rs.getInt("n"), rs.getInt("u"), rs.getInt("p")),
                args.toArray());
        int all = 0, unused = 0, peak = 0;
        for (DayCount d : byDay) {
            if (d.day().isBefore(q.from()) || d.day().isAfter(q.to())) continue;
            all += d.all();
            unused += d.unused();
            peak += d.peak();
        }

        List<Object> rowArgs = new ArrayList<>(args);
        StringBuilder rowWhere = new StringBuilder(where).append(" AND started_at >= ? AND started_at < ?");
        rowArgs.add(Timestamp.valueOf(q.from().atStartOfDay()));
        rowArgs.add(Timestamp.valueOf(q.to().plusDays(1).atStartOfDay()));
        if ("unused".equals(q.filter())) rowWhere.append(" AND st = 'UNUSED'");
        if ("peak".equals(q.filter())) rowWhere.append(" AND st = 'PEAK'");

        if (q.exact() == null) {
            int total = "unused".equals(q.filter()) ? unused : "peak".equals(q.filter()) ? peak : all;
            List<RawRow> raw = list(rowWhere + " ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?", rowArgs, limit, q.offset());
            return new SearchResult(enrich(raw), total, List.of(), 0, all, unused, peak, byDay);
        }
        List<Object> exactArgs = new ArrayList<>(rowArgs);
        exactArgs.add(q.exact());
        List<RawRow> exact = list(rowWhere + " AND value = ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?", exactArgs, limit, q.offset());
        int exactTotal = count(rowWhere + " AND value = ?", exactArgs);
        List<Object> nearArgs = new ArrayList<>(rowArgs);
        nearArgs.add(q.exact());
        List<Object> nearOrder = new ArrayList<>(nearArgs);
        nearOrder.add(q.exact());
        List<RawRow> near = list(rowWhere + " AND value <> ? ORDER BY abs(value - ?), started_at DESC LIMIT ? OFFSET ?", nearOrder, limit, q.offset());
        int nearTotal = count(rowWhere + " AND value <> ?", nearArgs);
        return new SearchResult(enrich(exact), exactTotal, enrich(near), nearTotal, all, unused, peak, byDay);
    }

    /** 1 日の読数すべて（時間軸）。条件で薄くするのは画面の仕事 */
    public List<Row> day(LocalDate day) {
        List<Object> args = List.of(Timestamp.valueOf(day.atStartOfDay()), Timestamp.valueOf(day.plusDays(1).atStartOfDay()));
        return enrich(list(" WHERE started_at >= ? AND started_at < ? ORDER BY started_at, id LIMIT ? OFFSET ?", args, 2000, 0));
    }

    private record RawRow(long id, String kind, BigDecimal value, LocalDateTime trip, LocalDateTime started, LocalDateTime ended,
                          String st, Long takeId, BigDecimal takenValue, String field, Integer targetRow, Long slipId,
                          Integer skew, String agentId, String takeMode) {}

    private List<RawRow> list(String tail, List<Object> args, int limit, int offset) {
        List<Object> a = new ArrayList<>(args);
        a.add(limit);
        a.add(Math.max(0, offset));
        return jdbc.query(CLASSIFIED + "SELECT * FROM k" + tail, (rs, i) -> raw(rs), a.toArray());
    }

    private int count(String tail, List<Object> args) {
        Integer n = jdbc.queryForObject(CLASSIFIED + "SELECT count(*) FROM k" + tail, Integer.class, args.toArray());
        return n == null ? 0 : n;
    }

    private static RawRow raw(ResultSet rs) throws SQLException {
        Timestamp ended = rs.getTimestamp("ended_at");
        return new RawRow(rs.getLong("id"), rs.getString("kind"), rs.getBigDecimal("value"),
                rs.getTimestamp("trip_started_at").toLocalDateTime(), rs.getTimestamp("started_at").toLocalDateTime(),
                ended == null ? null : ended.toLocalDateTime(), rs.getString("st"), (Long) rs.getObject("take_id"),
                rs.getBigDecimal("taken_value"), rs.getString("target_field"), (Integer) toInt(rs.getObject("target_row")),
                (Long) rs.getObject("slip_id"), (Integer) rs.getObject("clock_skew_ms"), rs.getString("agent_id"),
                recentMode(rs.getString("take_mode")));
    }

    private static Integer toInt(Object o) {
        return o == null ? null : ((Number) o).intValue();
    }

    // ── 伝票との結び付け ──

    /** grossTakeId・tareTakeId: 格に保存した取り入れ（V203・取り入れた直後のまま保存した時だけ） */
    private record ItemRow(long slipId, int slipNo, LocalDateTime at, String plate, boolean isVoid, int lineNo, BigDecimal gross, BigDecimal tare,
                           Long grossTakeId, Long tareTakeId) {}

    private static final String ITEMS = "SELECT s.id, s.slip_no, s.transaction_date, s.plate_no, s.status, si.line_no, si.gross_weight, si.empty_weight, si.gross_scale_take_id, si.tare_scale_take_id "
            + "FROM slips s JOIN slip_items si ON si.slip_id = s.id ";

    private static ItemRow item(ResultSet rs) throws SQLException {
        return new ItemRow(rs.getLong("id"), rs.getInt("slip_no"), rs.getTimestamp("transaction_date").toLocalDateTime(),
                rs.getString("plate_no"), "VOID".equals(rs.getString("status")), rs.getInt("line_no"),
                rs.getBigDecimal("gross_weight"), rs.getBigDecimal("empty_weight"),
                (Long) rs.getObject("gross_scale_take_id", Long.class), (Long) rs.getObject("tare_scale_take_id", Long.class));
    }

    private List<Row> enrich(List<RawRow> rows) {
        if (rows.isEmpty()) return List.of();
        Map<Long, List<ItemRow>> bySlip = new HashMap<>();
        List<Long> slipIds = rows.stream().map(RawRow::slipId).filter(java.util.Objects::nonNull).distinct().toList();
        if (!slipIds.isEmpty()) {
            jdbc.query(ITEMS + "WHERE s.id IN (" + marks(slipIds) + ") ORDER BY si.line_no",
                    (ResultSet rs) -> { ItemRow it = item(rs); bySlip.computeIfAbsent(it.slipId(), x -> new ArrayList<>()).add(it); },
                    slipIds.toArray());
        }
        Map<LocalDate, List<ItemRow>> guessByDay = guessItems(rows.stream().filter(r -> "GUESS".equals(r.st()))
                .map(r -> r.started().toLocalDate()).distinct().toList());

        Map<Long, Cam> cams = cams(rows.stream().map(RawRow::id).toList());
        Set<Long> curves = withCurve(rows.stream().map(RawRow::id).toList());
        List<Row> out = new ArrayList<>(rows.size());
        for (RawRow r : rows) {
            String status = r.st();
            Long slipId = null;
            Integer slipNo = null;
            String plate = null;
            boolean isVoid = false;
            String field = r.field();
            Integer lineNo = null;
            BigDecimal slipValue = null;
            if ("TAKEN".equals(r.st())) {
                List<ItemRow> items = r.slipId() == null ? null : bySlip.get(r.slipId());
                if (items == null || items.isEmpty()) {
                    status = "TAKEN_UNSAVED";
                } else {
                    ItemRow first = items.get(0);
                    slipId = first.slipId();
                    slipNo = first.slipNo();
                    plate = first.plate();
                    isVoid = first.isVoid();
                    ItemRow same = items.stream().filter(i -> same(valueOf(i, r.field()), r.takenValue())).findFirst().orElse(null);
                    if (same != null) {
                        status = "USED";
                        lineNo = same.lineNo();
                        slipValue = valueOf(same, r.field());
                    } else {
                        status = "EDITED";
                        ItemRow at = r.targetRow() == null || r.targetRow() >= items.size() ? first : items.get(r.targetRow());
                        lineNo = at.lineNo();
                        slipValue = valueOf(at, r.field());
                    }
                }
            } else if ("GUESS".equals(r.st())) {
                ItemRow hit = guessItem(guessByDay.get(r.started().toLocalDate()), r.value(), r.started());
                if (hit == null) {
                    status = r.st(); // 分類の後で伝票が変わった瞬間。番号なしで推定のまま
                } else {
                    slipId = hit.slipId();
                    slipNo = hit.slipNo();
                    plate = hit.plate();
                    field = same(hit.gross(), r.value()) ? "gross" : "tare";
                    lineNo = hit.lineNo();
                    slipValue = r.value();
                }
            }
            out.add(new Row(r.id(), r.kind(), r.value(), r.trip(), r.started(), r.ended(), status, slipId, slipNo, plate, isVoid,
                    field, lineNo, slipValue, r.skew(), r.agentId(), r.takeMode(), cams.get(r.id()),
                    curves.contains(r.id()) ? Boolean.TRUE : null));
        }
        return out;
    }

    /** 読数 id → カメラが見た車。行が無い読数は入らない */
    private Map<Long, Cam> cams(Collection<Long> eventIds) {
        Map<Long, Cam> out = new HashMap<>();
        List<Long> ids = eventIds.stream().filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return out;
        jdbc.query("SELECT event_id, state, plate_no, plate_region, plate_class, plate_kana, full_read, vehicle_type, source, look_taken_at "
                        + "FROM scale_history_plates WHERE event_id IN (" + marks(ids) + ")",
                (ResultSet rs) -> {
                    Timestamp look = rs.getTimestamp("look_taken_at");
                    out.put(rs.getLong("event_id"), new Cam(rs.getString("state"), rs.getString("plate_no"),
                            rs.getString("plate_region"), rs.getString("plate_class"), rs.getString("plate_kana"),
                            rs.getBoolean("full_read"), rs.getString("vehicle_type"), rs.getString("source"),
                            look == null ? null : look.toLocalDateTime()));
                },
                ids.toArray());
        return out;
    }

    /**
     * カメラが「この 4 桁の車が秤に乗っていた」と見た読数（新しい順）。伝票の車番では引けない
     * 未開単の車・別の車番で開単した車も出る（大王 11-24「哪个车在那个时刻称重了」）。WEAK も含める（画面は弱いと言う）
     */
    public List<Row> byCamPlate(String plate, LocalDate from, LocalDate to, int limit) {
        int cap = Math.max(1, Math.min(limit <= 0 ? 200 : limit, MAX_LIMIT));
        // カメラの答えは「0123」「・123」のまま残す（画面の詳細に出す）ので、引くときに samePlate と同じ口径＝数字だけ・先頭の 0 を落として比べる
        String want = digits(plate);
        if (want.isEmpty()) return List.of();
        List<Object> args = List.of(want, Timestamp.valueOf(from.atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        return enrich(list(" WHERE id IN (SELECT event_id FROM scale_history_plates"
                + " WHERE regexp_replace(regexp_replace(plate_no, '[^0-9]', '', 'g'), '^0+(?=.)', '') = ? AND state IN ('SOLID', 'WEAK'))"
                + " AND started_at >= ? AND started_at < ? ORDER BY started_at DESC, id DESC LIMIT ? OFFSET ?", args, cap, 0));
    }

    private Map<LocalDate, List<ItemRow>> guessItems(Collection<LocalDate> days) {
        Map<LocalDate, List<ItemRow>> out = new HashMap<>();
        for (LocalDate d : days) {
            out.put(d, jdbc.query(ITEMS + "WHERE s.status <> 'VOID' AND s.transaction_date >= ? AND s.transaction_date < ? ORDER BY s.id, si.line_no",
                    (rs, i) -> item(rs), Timestamp.valueOf(d.atStartOfDay()), Timestamp.valueOf(d.plusDays(1).atStartOfDay())));
        }
        return out;
    }

    private static ItemRow guessItem(List<ItemRow> items, BigDecimal value, LocalDateTime at) {
        if (items == null) return null;
        return items.stream().filter(i -> same(i.gross(), value) || same(i.tare(), value))
                .min(Comparator.comparingLong(i -> Math.abs(Duration.between(i.at(), at).toSeconds()))).orElse(null);
    }

    private static BigDecimal valueOf(ItemRow i, String field) {
        return "tare".equals(field) ? i.tare() : i.gross();
    }

    private static boolean same(BigDecimal a, BigDecimal b) {
        return a != null && b != null && a.compareTo(b) == 0;
    }

    private static String marks(Collection<?> c) {
        return c.stream().map(x -> "?").collect(Collectors.joining(","));
    }

    // ── 車番・伝票番号 ──

    /** 車番 → その車の伝票の総重量と皮重。重量のない行は出さない */
    public SlipSearchResult byPlate(String plate, LocalDate from, LocalDate to, int limit) {
        List<LocalDate> days = jdbc.query("SELECT CAST(s.transaction_date AS DATE) d FROM slips s WHERE s.plate_no = ? "
                        + "AND s.transaction_date >= (SELECT COALESCE(min(started_at), now()) FROM scale_history_events WHERE source = 'truck') - INTERVAL '1 day' "
                        + "AND EXISTS (SELECT 1 FROM slip_items si WHERE si.slip_id = s.id AND (si.gross_weight > 0 OR si.empty_weight > 0)) ORDER BY 1 DESC",
                (rs, i) -> rs.getObject("d", LocalDate.class), plate);
        List<ItemRow> items = jdbc.query(ITEMS + "WHERE s.plate_no = ? AND s.transaction_date >= ? AND s.transaction_date < ? "
                        + "AND (si.gross_weight > 0 OR si.empty_weight > 0) ORDER BY s.transaction_date DESC, s.id DESC, si.line_no",
                (rs, i) -> item(rs), plate, Timestamp.valueOf(from.atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        int cap = Math.max(1, Math.min(limit <= 0 ? 200 : limit, MAX_LIMIT));
        return new SlipSearchResult(lines(items.subList(0, Math.min(cap, items.size()))), items.size(), days);
    }

    public SlipDetail bySlipNo(int slipNo) {
        List<ItemRow> items = jdbc.query(ITEMS + "WHERE s.slip_no = ? AND (si.gross_weight > 0 OR si.empty_weight > 0) ORDER BY si.line_no",
                (rs, i) -> item(rs), slipNo);
        if (items.isEmpty()) {
            List<LocalDate> d = jdbc.query("SELECT CAST(transaction_date AS DATE) d FROM slips WHERE slip_no = ?",
                    (rs, i) -> rs.getObject("d", LocalDate.class), slipNo);
            return d.isEmpty() ? new SlipDetail(false, slipNo, null, null, false, List.of(), List.of())
                    : new SlipDetail(true, slipNo, d.get(0), null, false, List.of(), List.of());
        }
        ItemRow first = items.get(0);
        LocalDate day = first.at().toLocalDate();
        List<Row> readings = day(day).stream().filter(r -> first.slipId() == (r.slipId() == null ? -1 : r.slipId())).toList();
        return new SlipDetail(true, slipNo, day, first.plate(), first.isVoid(), lines(items), readings);
    }

    private List<SlipLine> lines(List<ItemRow> items) {
        if (items.isEmpty()) return List.of();
        LocalDate lo = items.stream().map(i -> i.at().toLocalDate()).min(Comparator.naturalOrder()).orElseThrow();
        LocalDate hi = items.stream().map(i -> i.at().toLocalDate()).max(Comparator.naturalOrder()).orElseThrow();
        List<Long> ids = items.stream().map(ItemRow::slipId).distinct().toList();
        // 伝票に結ばれた取り入れ
        Map<Long, List<TakeRow>> takes = new HashMap<>();
        jdbc.query("""
                SELECT id, slip_id, target_field, target_row, taken_value, raw_value, taken_at, boot_id, reading_seq, take_mode FROM (
                  SELECT t.id, COALESCE(t.target_slip_id, l.slip_id) AS slip_id, t.target_field, t.target_row, t.taken_value, t.raw_value, t.taken_at, t.boot_id, t.reading_seq, t.take_mode
                  FROM scale_takes t LEFT JOIN shared_work_slip_links l ON t.channel = 'FIELD' AND t.target_slip_id IS NULL AND l.work_id::text = t.target_ref
                  WHERE t.source = 'truck' AND t.discarded_at IS NULL) x
                WHERE slip_id IN (%s) ORDER BY taken_at DESC, id DESC""".formatted(marks(ids)), (ResultSet rs) -> {
            TakeRow t = new TakeRow(rs.getLong("id"), rs.getString("target_field"), toInt(rs.getObject("target_row")), rs.getBigDecimal("taken_value"),
                    rs.getBigDecimal("raw_value"), rs.getTimestamp("taken_at").toLocalDateTime(),
                    ScaleTakeService.HISTORY_BOOT.equals(rs.getString("boot_id")) ? Long.valueOf(rs.getLong("reading_seq")) : null,
                    rs.getString("boot_id"), rs.getLong("reading_seq"), recentMode(rs.getString("take_mode")));
            takes.computeIfAbsent(rs.getLong("slip_id"), x -> new ArrayList<>()).add(t);
        }, ids.toArray());
        // その期間の読数（取り入れの読数・推定の候補）
        List<RawEvent> events = jdbc.query("SELECT id, value, started_at, ended_at, boot_id, reading_seq FROM scale_history_events WHERE source = 'truck' AND kind = 'STABLE' "
                        + "AND started_at >= ? AND started_at < ? ORDER BY started_at",
                (rs, i) -> rawEvent(rs),
                Timestamp.valueOf(lo.atStartOfDay()), Timestamp.valueOf(hi.plusDays(1).atStartOfDay()));
        // 履歴から入れた行は入れた時刻が読数の時刻と離れる（前の日のこともある）ので番号で引く
        List<Long> historyIds = takes.values().stream().flatMap(List::stream).map(TakeRow::historyEventId).filter(Objects::nonNull).distinct().toList();
        Map<Long, RawEvent> byId = new HashMap<>();
        if (!historyIds.isEmpty()) {
            jdbc.query("SELECT id, value, started_at, ended_at, boot_id, reading_seq FROM scale_history_events WHERE id IN (%s)".formatted(marks(historyIds)),
                    (ResultSet rs) -> { byId.put(rs.getLong("id"), rawEvent(rs)); }, historyIds.toArray());
        }
        Map<Long, List<ItemRow>> bySlip = items.stream().collect(Collectors.groupingBy(ItemRow::slipId, LinkedHashMap::new, Collectors.toList()));
        List<SlipLine> out = new ArrayList<>(items.size());
        for (ItemRow i : items) {
            List<TakeRow> ts = takes.getOrDefault(i.slipId(), List.of());
            int rowIndex = bySlip.get(i.slipId()).indexOf(i);
            out.add(new SlipLine(i.slipId(), i.slipNo(), i.at(), i.plate(), i.isVoid(), i.lineNo(),
                    cell(i.gross(), "gross", rowIndex, i.grossTakeId(), ts, events, byId, i.at()), cell(i.tare(), "tare", rowIndex, i.tareTakeId(), ts, events, byId, i.at())));
        }
        return out;
    }

    private record TakeRow(long id, String field, Integer row, BigDecimal taken, BigDecimal raw, LocalDateTime at, Long historyEventId,
                           String bootId, long readingSeq, String takeMode) {}

    // ── 開単頁の格の車（大王 2026-11-24 問答卡「三处一起做」・草稿 78dawSjLxcew6WnnajdEfM・V231） ──

    /** 1 回に聞ける取り入れの数（1 伝票 7 行 × 総重量・皮重 ＝ 14 を十分に上回る） */
    static final int MAX_TAKE_PLATES = 50;

    /**
     * 取り入れ 1 件の「その読数の時に秤の上に居た車」。{@code state} が null ＝読数に結べない（揺れ中の取り入れ・読数が消えた）か、
     * まだ記録の行が無い（安定から 60 秒たっていない）。どちらも画面は「—」。顧客は持たない（裁定 254）
     */
    public record TakePlate(long takeId, Long eventId, String state, String plateNo, String region, String classNo, String kana,
                            boolean full) {}

    /**
     * 開単頁が持つ取り入れ（{@code scale_takes.id}）から車を引く。伝票の保存前でも保存後（V203 の take_id）でも同じ道。
     * 取り入れ → 読数の結び方は按车看と同じ {@link #eventOf}（番号を先に見る・揺れ中は結ばない）。読むだけ。
     */
    public List<TakePlate> takePlates(Collection<Long> takeIds) {
        List<Long> ids = takeIds.stream().filter(Objects::nonNull).distinct().limit(MAX_TAKE_PLATES).toList();
        if (ids.isEmpty()) return List.of();
        List<TakeRow> ts = jdbc.query("SELECT id, target_field, target_row, taken_value, raw_value, taken_at, boot_id, reading_seq, take_mode "
                        + "FROM scale_takes WHERE source = 'truck' AND id IN (" + marks(ids) + ")",
                (rs, i) -> new TakeRow(rs.getLong("id"), rs.getString("target_field"), toInt(rs.getObject("target_row")), rs.getBigDecimal("taken_value"),
                        rs.getBigDecimal("raw_value"), rs.getTimestamp("taken_at").toLocalDateTime(),
                        ScaleTakeService.HISTORY_BOOT.equals(rs.getString("boot_id")) ? Long.valueOf(rs.getLong("reading_seq")) : null,
                        rs.getString("boot_id"), rs.getLong("reading_seq"), recentMode(rs.getString("take_mode"))),
                ids.toArray());
        if (ts.isEmpty()) return List.of();
        LocalDateTime lo = ts.stream().map(TakeRow::at).min(Comparator.naturalOrder()).orElseThrow();
        LocalDateTime hi = ts.stream().map(TakeRow::at).max(Comparator.naturalOrder()).orElseThrow();
        // 「直前」は降りてから 60 秒まで取れる・番号で結ぶのが先なので、窓は広めに取る（1 日 600 件ほどの安定読数の 2 時間ぶん）
        List<RawEvent> events = jdbc.query("SELECT id, value, started_at, ended_at, boot_id, reading_seq FROM scale_history_events "
                        + "WHERE source = 'truck' AND kind = 'STABLE' AND started_at >= ? AND started_at <= ? ORDER BY started_at",
                (rs, i) -> rawEvent(rs), Timestamp.valueOf(lo.minusHours(2)), Timestamp.valueOf(hi.plusMinutes(1)));
        List<Long> historyIds = ts.stream().map(TakeRow::historyEventId).filter(Objects::nonNull).distinct().toList();
        Map<Long, RawEvent> byId = new HashMap<>();
        if (!historyIds.isEmpty()) {
            jdbc.query("SELECT id, value, started_at, ended_at, boot_id, reading_seq FROM scale_history_events WHERE id IN (%s)".formatted(marks(historyIds)),
                    (ResultSet rs) -> { byId.put(rs.getLong("id"), rawEvent(rs)); }, historyIds.toArray());
        }
        Map<Long, Long> eventOfTake = new HashMap<>();
        for (TakeRow t : ts) {
            RawEvent e = eventOf(t, events, byId);
            if (e != null) eventOfTake.put(t.id(), e.id());
        }
        Map<Long, Cam> cams = cams(eventOfTake.values());
        List<TakePlate> out = new ArrayList<>(ts.size());
        for (TakeRow t : ts) {
            Long ev = eventOfTake.get(t.id());
            Cam c = ev == null ? null : cams.get(ev);
            out.add(c == null ? new TakePlate(t.id(), ev, null, null, null, null, null, false)
                    : new TakePlate(t.id(), ev, c.state(), c.plateNo(), c.region(), c.classNo(), c.kana(), c.full()));
        }
        return out;
    }

    /**
     * 「この車のふだんの空車」（大王 2026-11-24 問答卡: 提示だけ・来过 3 次以上才显示）。{@code plate} は伝票の車番。
     * 按车看の空車偏軽と同じ口径（{@link #pastTrips}: 拆単を 1 趟に畳む・作廃を数えない・直近 10 趟）。
     * {@code min}〜{@code max} は数えた趟の幅、{@code median} は偏軽の比べる相手と同じ数。3 趟未満・車番 0／空は null。
     */
    public record UsualTare(String plate, int samples, BigDecimal min, BigDecimal max, BigDecimal median) {}

    public UsualTare usualTareOf(String plate, Long excludeSlipId) {
        String p = plateOrNull(plate);
        if (p == null) return null;
        LocalDateTime now = LocalDateTime.ofInstant(hub.now(), JstBusinessDate.ZONE);
        Set<Long> exclude = excludeSlipId == null ? Set.of() : Set.of(excludeSlipId);
        List<PastTrip> past = pastTrips(List.of(p), now).getOrDefault(p, List.of());
        BigDecimal median = usualTare(past, exclude, now);
        if (median == null) return null;
        List<BigDecimal> v = past.stream()
                .filter(x -> x.tare() != null && x.slipIds().stream().noneMatch(exclude::contains) && x.at().isBefore(now))
                .limit(USUAL_TARE_SAMPLES).map(PastTrip::tare).sorted().toList();
        return new UsualTare(p, v.size(), v.get(0), v.get(v.size() - 1), median);
    }

    /** 画面へ出す取り入れ方。安定（今までの全部）と空は null ＝何も言わない */
    private static String recentMode(String mode) {
        return "JUST_LEFT".equals(mode) || "UNSTABLE".equals(mode) ? mode : null;
    }
    private record RawEvent(long id, BigDecimal value, LocalDateTime started, LocalDateTime ended, String bootId, Long readingSeq) {}

    private static RawEvent rawEvent(ResultSet rs) throws java.sql.SQLException {
        return new RawEvent(rs.getLong("id"), rs.getBigDecimal("value"), rs.getTimestamp("started_at").toLocalDateTime(),
                rs.getTimestamp("ended_at") == null ? null : rs.getTimestamp("ended_at").toLocalDateTime(),
                rs.getString("boot_id"), rs.getObject("reading_seq") == null ? null : rs.getLong("reading_seq"));
    }

    private static Cell cell(BigDecimal value, String field, int rowIndex, Long savedTakeId, List<TakeRow> takes, List<RawEvent> events,
                             Map<Long, RawEvent> byId, LocalDateTime slipAt) {
        BigDecimal v = value == null ? BigDecimal.ZERO : value;
        // 格に保存した取り入れがあればそれだけを見る（同じ重さを安定・揺れで 2 回取っても取り違えない・#1590 Codex P2）
        if (savedTakeId != null) {
            for (TakeRow t : takes) {
                if (t.id() != savedTakeId || !field.equals(t.field())) continue;
                RawEvent e = eventOf(t, events, byId);
                return new Cell(v, same(t.taken(), v) ? "SCALE" : "EDITED", e == null ? null : e.id(), t.raw(), t.at(), t.takeMode());
            }
        }
        // 旧い伝票（take_id なし）は推定。新しい取り入れを先に見る
        for (TakeRow t : takes) {
            if (!field.equals(t.field()) || !same(t.taken(), v)) continue;
            RawEvent e = eventOf(t, events, byId);
            return new Cell(v, "SCALE", e == null ? null : e.id(), t.raw(), t.at(), t.takeMode());
        }
        for (TakeRow t : takes) {
            if (!field.equals(t.field()) || t.row() == null || t.row() != rowIndex) continue;
            RawEvent e = eventOf(t, events, byId);
            return new Cell(v, "EDITED", e == null ? null : e.id(), t.raw(), t.at(), t.takeMode());
        }
        if (v.signum() > 0) {
            RawEvent near = events.stream().filter(e -> same(e.value(), v) && e.started().toLocalDate().equals(slipAt.toLocalDate()))
                    .min(Comparator.comparingLong(e -> Math.abs(Duration.between(e.started(), slipAt).toSeconds()))).orElse(null);
            if (near != null) return new Cell(v, "GUESS", near.id(), near.value(), near.started(), null);
        }
        return new Cell(v, "TYPED", null, null, null, null);
    }

    private static RawEvent eventOf(TakeRow t, List<RawEvent> events, Map<Long, RawEvent> byId) {
        if (t.historyEventId() != null) return byId.get(t.historyEventId());
        // 揺れ中の取り入れは安定読数から来ていない（番号は専用の負の数）。時刻の窓で同じ値の安定読数を拾うと
        // 「安定から取った」と偽る（揺れの後に同じ値で落ち着くことはよくある）ので結ばない
        if ("UNSTABLE".equals(t.takeMode())) return null;
        // 同じ読数の番号を先に見る（「直前」は降りてから 60 秒まで取れるので時刻の窓では漏れる・#1586 Codex P2）
        RawEvent bySeq = events.stream().filter(e -> t.bootId() != null && t.bootId().equals(e.bootId())
                && e.readingSeq() != null && e.readingSeq() == t.readingSeq()).findFirst().orElse(null);
        if (bySeq != null) return bySeq;
        return events.stream().filter(e -> same(e.value(), t.raw())
                        && !t.at().isBefore(e.started().minusSeconds(10))
                        && (e.ended() == null || !t.at().isAfter(e.ended().plusSeconds(10))))
                .findFirst().orElse(null);
    }

    // ── 按车看（裁定 247〔仮番〕） ──

    /** 空車偏軽: その車のふだんの空車よりこれ以上軽ければ印を付ける */
    public static final BigDecimal LIGHT_TARE_KG = new BigDecimal("100");
    /** ふだんの空車＝直近この回数の空車の中位数 */
    static final int USUAL_TARE_SAMPLES = 10;
    /** 比べるのはこの回数以上来た車だけ（来たばかりの車に「軽い」と言わない） */
    static final int USUAL_TARE_MIN = 3;
    /** 伝票の付かない読数で「按车看」に出すのはこの重さから（それより軽いのは按时间で畳む小读数） */
    public static final BigDecimal HEAVY_KG = new BigDecimal("700");

    /**
     * 一車一趟一行。{@code plate} は伝票の車番（0・空は null で返し、画面は「—」）。
     * {@code tripNo}/{@code tripsOfPlate}: 同じ日の同じ車の何趟目か。拆単（同じ総重量の読数を分けた伝票）は 1 行に畳み単号を並べる。
     * {@code mismatch}: 秤から入れた値をあとで手で変えた格がある（「和秤记录一致」の逆。容差は今は設けない）。
     * {@code usualTare}: その車の直近 10 回の空車の中位数（3 回未満なら null）。{@code lightTare}: それより 100kg 以上軽い。
     * {@code customerId}/{@code customerName}: その趟の最初の伝票の客（裁定 248〔仮番〕の絞り込み用）。伝票に写した当時の名前で、
     * 画面に出すだけ —— 🔴 ログ・使用記録・統計へは書かない（大王 10-22）。
     */
    public record TruckTrip(String plate, List<Integer> slipNos, List<Long> slipIds, String direction, int tripNo, int tripsOfPlate,
                            LocalDateTime inAt, BigDecimal gross, String grossHow, LocalDateTime outAt, BigDecimal tare, String tareHow,
                            BigDecimal net, boolean mismatch, String operator, BigDecimal usualTare, boolean lightTare,
                            Long customerId, String customerName,
                            /* 格に入っている値の元になった秤の読数（手で直した格で「伝票 X／秤 Y」と言うため。無ければ null） */
                            BigDecimal grossReading, BigDecimal tareReading,
                            /* 進来・出去の格の取り入れ方（V209）。JUST_LEFT＝車が降りた後／UNSTABLE＝揺れ中。安定・手打ちは null */
                            String grossTakeMode, String tareTakeMode,
                            /* 進来・出去の読数の時に秤の上にいたとカメラが見た車（V231〔仮番〕）。無ければ null */
                            Cam grossCam, Cam tareCam,
                            /* 伝票の車番とカメラの車番（SOLID）が違う —— 記録頁で標すだけ・開単は止めない（大王 11-24 卡答） */
                            boolean plateDiff) {}
    /** {@code unslipped}: 伝票の付かない 700kg 以上の安定読数（開単されていない車の候補） */
    public record TruckDay(LocalDate day, List<TruckTrip> trips, int mismatch, int lightTare, List<Row> unslipped, int plateDiff) {}

    /** 日付の範囲で按车看（裁定 248〔仮番〕）。{@code clamped}: 範囲が長すぎて終わりの {@link #MAX_TRUCK_DAYS} 日だけ返した */
    public record TruckRange(LocalDate from, LocalDate to, boolean clamped, List<TruckDay> days) {}

    /** 按车看を一度に返す日数の上限（1 日ごとに数本の SQL。これを超えたら終わりの側だけ返し、画面が言う） */
    public static final int MAX_TRUCK_DAYS = 31;

    private record SlipHead(String slipType, String operator, Long customerId, String customerName) {}

    /** {@code from}〜{@code to}（両端を含む・逆なら入れ替える）を新しい日から順に。長すぎる範囲は終わりの 31 日だけ */
    public TruckRange trucksRange(LocalDate from, LocalDate to) {
        LocalDate a = from.isAfter(to) ? to : from;
        LocalDate b = from.isAfter(to) ? from : to;
        boolean clamped = a.isBefore(b.minusDays(MAX_TRUCK_DAYS - 1L));
        if (clamped) a = b.minusDays(MAX_TRUCK_DAYS - 1L);
        List<TruckDay> days = new ArrayList<>();
        for (LocalDate d = b; !d.isBefore(a); d = d.minusDays(1)) days.add(trucks(d));
        return new TruckRange(a, b, clamped, days);
    }

    public TruckDay trucks(LocalDate day) {
        List<ItemRow> items = jdbc.query(ITEMS + "WHERE s.status <> 'VOID' AND s.transaction_date >= ? AND s.transaction_date < ? "
                        + "AND (si.gross_weight > 0 OR si.empty_weight > 0) ORDER BY s.transaction_date, s.id, si.line_no",
                (rs, i) -> item(rs), Timestamp.valueOf(day.atStartOfDay()), Timestamp.valueOf(day.plusDays(1).atStartOfDay()));
        List<Row> unslipped = day(day).stream()
                .filter(r -> "STABLE".equals(r.kind()) && "UNUSED".equals(r.status()) && r.value().compareTo(HEAVY_KG) >= 0)
                .toList();
        if (items.isEmpty()) return new TruckDay(day, List.of(), 0, 0, unslipped, 0);

        List<Long> ids = items.stream().map(ItemRow::slipId).distinct().toList();
        Map<Long, SlipHead> heads = new HashMap<>();
        jdbc.query("SELECT id, slip_type, operator_name, customer_id, customer_name FROM slips WHERE id IN (" + marks(ids) + ")",
                (ResultSet rs) -> { heads.put(rs.getLong("id"), new SlipHead(rs.getString("slip_type"), rs.getString("operator_name"),
                        rs.getObject("customer_id") == null ? null : rs.getLong("customer_id"), rs.getString("customer_name"))); },
                ids.toArray());

        // 伝票ごとに: 進来＝車の総重量の格（truckGross）・出去＝最後の皮重の格
        record One(long slipId, int slipNo, LocalDateTime at, String plate, Cell gross, Cell tare, boolean edited) {}
        Map<Long, List<SlipLine>> bySlip = lines(items).stream()
                .collect(Collectors.groupingBy(SlipLine::slipId, LinkedHashMap::new, Collectors.toList()));
        List<One> ones = new ArrayList<>();
        for (List<SlipLine> ls : bySlip.values()) {
            Cell tare = null;
            for (SlipLine l : ls) if (l.tare().value().signum() > 0) tare = l.tare();
            Cell gross = truckGross(ls, tare);
            SlipLine f = ls.get(0);
            ones.add(new One(f.slipId(), f.slipNo(), f.at(), plateOrNull(f.plate()), gross, tare,
                    // 对不上は畳む前に全部の格で見る（中の行・0 に直した格も）
                    ls.stream().anyMatch(l -> "EDITED".equals(l.gross().how()) || "EDITED".equals(l.tare().how()))));
        }

        // 拆単: 同じ総重量の読数から入れた伝票は 1 趟
        Map<String, List<One>> groups = new LinkedHashMap<>();
        for (One o : ones) {
            // 推定（GUESS）は同じ値の別の車を拾い得るので畳まない。秤から入れた格だけ・同じ車番だけ
            boolean took = o.gross() != null && o.gross().readingId() != null && !"GUESS".equals(o.gross().how());
            String key = took ? "r" + o.gross().readingId() + "|" + o.plate() : "s" + o.slipId();
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(o);
        }

        Map<String, List<PastTrip>> pastTares = pastTrips(ones.stream().map(One::plate).filter(Objects::nonNull).distinct().toList(),
                day.plusDays(1).atStartOfDay());
        List<Long> readingIds = new ArrayList<>();
        for (One o : ones) {
            if (o.gross() != null) readingIds.add(o.gross().readingId());
            if (o.tare() != null) readingIds.add(o.tare().readingId());
        }
        Map<Long, Cam> cams = cams(readingIds);
        List<TruckTrip> trips = new ArrayList<>();
        Map<String, Integer> seen = new HashMap<>();
        Map<String, Long> perPlate = groups.values().stream().map(g -> g.get(0).plate()).filter(Objects::nonNull)
                .collect(Collectors.groupingBy(p -> p, Collectors.counting()));
        for (List<One> g : groups.values()) {
            One first = g.get(0);
            Cell tare = null;
            for (One o : g) if (o.tare() != null) tare = o.tare();
            Cell gross = first.gross();
            String plate = first.plate();
            int tripNo = plate == null ? 1 : seen.merge(plate, 1, Integer::sum);
            int ofPlate = plate == null ? 1 : perPlate.get(plate).intValue();
            BigDecimal net = gross != null && tare != null ? gross.value().subtract(tare.value()) : null;
            boolean mismatch = g.stream().anyMatch(One::edited);
            Set<Long> mine = g.stream().map(One::slipId).collect(Collectors.toSet());
            BigDecimal usual = plate == null ? null : usualTare(pastTares.getOrDefault(plate, List.of()), mine, first.at());
            boolean light = usual != null && tare != null && usual.subtract(tare.value()).compareTo(LIGHT_TARE_KG) >= 0;
            SlipHead head = heads.get(first.slipId());
            Cam grossCam = camOf(gross, cams);
            Cam tareCam = camOf(tare, cams);
            trips.add(new TruckTrip(plate, g.stream().map(One::slipNo).toList(), g.stream().map(One::slipId).toList(),
                    head != null && "SALE".equals(head.slipType()) ? "OUT" : "IN", tripNo, ofPlate,
                    gross == null || gross.readingAt() == null ? first.at() : gross.readingAt(), gross == null ? null : gross.value(), gross == null ? null : gross.how(),
                    tare == null ? null : tare.readingAt(), tare == null ? null : tare.value(), tare == null ? null : tare.how(),
                    net, mismatch, head == null ? null : head.operator(), usual, light,
                    head == null ? null : head.customerId(), head == null ? null : head.customerName(),
                    gross == null ? null : gross.readingValue(), tare == null ? null : tare.readingValue(),
                    gross == null ? null : gross.takeMode(), tare == null ? null : tare.takeMode(),
                    grossCam, tareCam, plateDiff(plate, grossCam, tareCam)));
        }
        int mismatch = (int) trips.stream().filter(TruckTrip::mismatch).count();
        int light = (int) trips.stream().filter(TruckTrip::lightTare).count();
        int plateDiff = (int) trips.stream().filter(TruckTrip::plateDiff).count();
        return new TruckDay(day, trips, mismatch, light, unslipped, plateDiff);
    }

    /**
     * 格の値の元の読数をカメラが見た車。推定（GUESS）は同じ重さの別の車の読数を拾い得るので結ばない ——
     * 結ぶと「車号对不上」を偽って出す。秤から取り入れた格（SCALE・EDITED）だけ
     */
    private static Cam camOf(Cell c, Map<Long, Cam> cams) {
        if (c == null || c.readingId() == null) return null;
        if (!"SCALE".equals(c.how()) && !"EDITED".equals(c.how())) return null;
        return cams.get(c.readingId());
    }

    /**
     * 伝票の車番（4 桁）とカメラの車番が違う。カメラが SOLID（2 台一致か 1 台 2 枚一致・四要素揃い）のときだけ言う ——
     * WEAK・待読・板なし・伝票の車番が 0／空のときは黙る（大王 11-24「只在记录页标」）
     */
    static boolean plateDiff(String slipPlate, Cam gross, Cam tare) {
        if (slipPlate == null) return false;
        String mine = slipPlate.trim();
        for (Cam c : new Cam[] {gross, tare}) {
            if (c != null && c.solid() && !samePlate(mine, c.plateNo())) return true;
        }
        return false;
    }

    /**
     * 伝票は「0123」「123」、カメラは「・123」の形もあるので数字だけを数で比べる。
     * どちらかに数字が無ければ比べられない＝違うとは言わない
     */
    static boolean samePlate(String a, String b) {
        String x = digits(a);
        String y = digits(b);
        return x.isEmpty() || y.isEmpty() || x.equals(y);
    }

    private static String digits(String s) {
        if (s == null) return "";
        String d = s.replaceAll("[^0-9]", "").replaceFirst("^0+(?=.)", "");
        return d;
    }

    /**
     * 伝票のどの総重量が「車が入って来た重さ」か。1 行目が小秤の小物（1.5kg・皮重なし）の伝票があるので
     * 「最初の総重量」とは決めない（本番 2026-11-11: 1.5 − 4,680 = −4,678.5 と出た）。
     * ① 皮重を上回る最初の格 ② 無ければ（まだ皮重が無い＝場内の車）大秤から取り入れた最初の格（SCALE・EDITED） ③ それも無ければ最初の格。
     * 🔴 大秤の格を先に見ない: 1 行目の総重量が手打ち・2 行目が大秤（荷下ろし途中の値）の伝票で進来が途中の値になり、
     * 小物の格に取り入れの記録が残っている（値を直した＝EDITED）伝票では小物の値を拾う（A/A2 #1575）。
     * 過去の趟を数える SQL（{@link #pastTrips}）の「皮重を上回る最初の行・無ければ最初の行」と同じ向き。
     */
    static Cell truckGross(List<SlipLine> lines, Cell tare) {
        List<Cell> cells = lines.stream().map(SlipLine::gross).filter(c -> c.value().signum() > 0).toList();
        if (cells.isEmpty()) return null;
        java.util.Optional<Cell> overTare = tare == null ? java.util.Optional.empty()
                : cells.stream().filter(c -> c.value().compareTo(tare.value()) > 0).findFirst();
        return overTare
                .or(() -> cells.stream().filter(c -> "SCALE".equals(c.how()) || "EDITED".equals(c.how())).findFirst())
                .orElse(cells.get(0));
    }

    private static String plateOrNull(String plate) {
        if (plate == null) return null;
        String p = plate.trim();
        return p.isEmpty() || p.chars().allMatch(c -> c == '0') ? null : p;
    }

    /** 過去の一趟: 伝票 id 群・時刻・最後の皮重（無ければ null） */
    record PastTrip(Set<Long> slipIds, LocalDateTime at, BigDecimal tare) {}

    /**
     * 車ごとの過去の趟（新しい順）。拆単は今の列表と同じく一趟に畳む: 同じ日・同じ車・同じ最初の総重量の伝票は一趟、
     * 皮重はその趟の最後の伝票の最後の皮重（途中の伝票の皮重は荷下ろし中の値のことがあるので使わない）。
     */
    private Map<String, List<PastTrip>> pastTrips(List<String> plates, LocalDateTime before) {
        Map<String, List<PastTrip>> out = new HashMap<>();
        if (plates.isEmpty()) return out;
        List<Object> args = new ArrayList<>(plates);
        args.add(Timestamp.valueOf(before));
        record P(long id, String plate, LocalDateTime at, BigDecimal gross, BigDecimal tare) {}
        List<P> rows = jdbc.query("SELECT s.id, s.plate_no, s.transaction_date, "
                        // 総重量は皮重を上回る最初の行（1 行目が小物の伝票で小物を総重量と見ない）。無ければ最初の行
                        + "(SELECT si.gross_weight FROM slip_items si WHERE si.slip_id = s.id AND si.gross_weight > 0 ORDER BY (si.gross_weight > COALESCE(("
                        + "SELECT t2.empty_weight FROM slip_items t2 WHERE t2.slip_id = s.id AND t2.empty_weight > 0 ORDER BY t2.line_no DESC LIMIT 1), 0)) DESC, si.line_no LIMIT 1) AS g, "
                        + "(SELECT si.empty_weight FROM slip_items si WHERE si.slip_id = s.id AND si.empty_weight > 0 ORDER BY si.line_no DESC LIMIT 1) AS t "
                        + "FROM slips s WHERE s.plate_no IN (" + marks(plates) + ") AND s.transaction_date < ? AND s.status <> 'VOID' "
                        + "ORDER BY s.transaction_date, s.id",
                (rs, i) -> new P(rs.getLong("id"), rs.getString("plate_no").trim(), rs.getTimestamp("transaction_date").toLocalDateTime(),
                        rs.getBigDecimal("g"), rs.getBigDecimal("t")), args.toArray());
        Map<String, List<P>> groups = new LinkedHashMap<>();
        for (P r : rows) {
            if (r.gross() == null && r.tare() == null) continue;
            String key = r.plate() + "|" + r.at().toLocalDate() + "|" + (r.gross() == null ? "s" + r.id() : r.gross().stripTrailingZeros().toPlainString());
            groups.computeIfAbsent(key, k -> new ArrayList<>()).add(r);
        }
        for (List<P> g : groups.values()) {
            P last = g.get(g.size() - 1);
            out.computeIfAbsent(last.plate(), k -> new ArrayList<>()).add(new PastTrip(
                    g.stream().map(P::id).collect(Collectors.toSet()), g.get(0).at(), last.tare()));
        }
        out.values().forEach(l -> l.sort(Comparator.comparing(PastTrip::at).reversed()));
        return out;
    }

    /** この趟より前の、この趟の伝票を含まない趟の空車から直近 10 趟の中位数。3 趟未満なら null */
    static BigDecimal usualTare(List<PastTrip> past, Set<Long> exclude, LocalDateTime at) {
        List<BigDecimal> v = past.stream()
                .filter(x -> x.tare() != null && x.slipIds().stream().noneMatch(exclude::contains) && x.at().isBefore(at))
                .limit(USUAL_TARE_SAMPLES).map(PastTrip::tare).sorted().toList();
        if (v.size() < USUAL_TARE_MIN) return null;
        int n = v.size();
        return n % 2 == 1 ? v.get(n / 2) : v.get(n / 2 - 1).add(v.get(n / 2)).divide(BigDecimal.valueOf(2), 1, java.math.RoundingMode.HALF_UP);
    }

    // ── 確かさ ──

    public Trust trust(int days) {
        LocalDateTime now = LocalDateTime.ofInstant(hub.now(), JstBusinessDate.ZONE);
        LocalDate today = now.toLocalDate();
        LocalDate since = today.minusDays(Math.max(1, days) - 1L);

        LocalDate start = jdbc.queryForObject("SELECT CAST(min(started_at) AS DATE) FROM scale_history_events WHERE source = 'truck'", LocalDate.class);
        record Agent(LocalDateTime seen, int skew, int pending) {}
        List<Agent> agents = jdbc.query("SELECT last_seen_at, last_skew_ms, pending_count FROM scale_history_agents ORDER BY last_seen_at DESC",
                (rs, i) -> new Agent(rs.getTimestamp(1).toLocalDateTime(), rs.getInt(2), rs.getInt(3)));
        Agent agent = agents.isEmpty() ? null : agents.get(0);

        Map<LocalDate, int[]> server = new HashMap<>();
        jdbc.query("SELECT CAST(started_at AS DATE) d, count(*) n, count(agent_uuid) a FROM scale_history_events "
                        + "WHERE source = 'truck' AND started_at >= ? GROUP BY 1",
                (ResultSet rs) -> { server.put(rs.getObject("d", LocalDate.class), new int[]{rs.getInt("n"), rs.getInt("a")}); },
                Timestamp.valueOf(since.atStartOfDay()));
        Map<LocalDate, Integer> agentCounts = new HashMap<>();
        jdbc.query("SELECT day, sum(count) n FROM scale_history_agent_counts WHERE source = 'truck' AND day >= ? GROUP BY 1",
                (ResultSet rs) -> { agentCounts.put(rs.getObject("day", LocalDate.class), rs.getInt("n")); }, Date.valueOf(since));
        List<Object[]> purges = jdbc.query("SELECT from_day, to_day FROM scale_history_purges WHERE kind <> 'SETTING' AND to_day >= ?",
                (rs, i) -> new Object[]{rs.getObject(1, LocalDate.class), rs.getObject(2, LocalDate.class)}, Date.valueOf(since));
        Map<LocalDate, List<Gap>> gaps = gaps(since, today);

        List<TrustDay> rows = new ArrayList<>();
        for (LocalDate d = today; !d.isBefore(since); d = d.minusDays(1)) {
            LocalDate day = d;
            int[] s = server.getOrDefault(d, new int[]{0, 0});
            boolean purged = purges.stream().anyMatch(p -> !day.isAfter((LocalDate) p[1]) && (p[0] == null || !day.isBefore((LocalDate) p[0])));
            rows.add(new TrustDay(d, agentCounts.get(d), s[0], s[1], gaps.getOrDefault(d, List.of()), purged));
        }
        ScaleReadingHub.Reading live = hub.current(TRUCK);
        boolean connected = live != null && ScaleReadingHub.connected(live, hub.now());
        return new Trust(today, start, agent == null ? null : agent.seen(),
                agent != null && Duration.between(agent.seen(), now).compareTo(SYNC_STALE) > 0,
                agent == null || Math.abs(agent.skew()) <= ScaleHistoryIngestService.SKEW_IGNORE_MS ? null : agent.skew(),
                agent == null ? 0 : agent.pending(), agent != null, connected, connected ? live.value() : null, rows,
                jdbc.query("SELECT from_day, to_day FROM scale_history_purges WHERE kind <> 'SETTING' AND events > 0 ORDER BY to_day",
                        (rs, i) -> new PurgedRange(rs.getObject(1, LocalDate.class), rs.getObject(2, LocalDate.class))),
                hub.truckEmptyMinutes(hub.now()));
    }

    /** 止まっていた間（乗り始めからのミリ秒） */
    public record Hold(long fromMs, long toMs) {}
    /** {@code points}＝[[乗り始めからのミリ秒, kg], …]（次の点までは同じ重さ）。{@code atMs}＝この読数を記録した位置（止まらなかった記録は最大値に届いた位置） */
    public record Curve(LocalDateTime startedAt, LocalDateTime endedAt, @com.fasterxml.jackson.annotation.JsonRawValue String points,
                        List<Hold> holds, long atMs) {}

    /**
     * この読数の乗り降りの重さの動き。無ければ null（動きを残し始める前・記録機が旧版・まだ降りていない・1 年を過ぎた）。
     * 時計のずれは便ごとに量り直すので、直した後の時刻でなく記録機の時計（{@code agent_trip_ms}）で同じ乗り降りを引く。
     */
    public Curve curve(long readingId) {
        record Found(LocalDateTime start, LocalDateTime end, String points, String agent, long tripMs, long at) {}
        List<Found> found = jdbc.query("SELECT c.trip_started_at, c.ended_at, c.points::text, c.agent_uuid, c.agent_trip_ms, e.trip_started_at, e.started_at, "
                        // PEAK の started_at は乗り始めなので、最大値に初めて届いた点を探す（絶対値で比べるのは記録機と同じ）
                        + "CASE WHEN e.kind = 'PEAK' THEN (SELECT CAST(p.v->>0 AS BIGINT) FROM jsonb_array_elements(c.points) WITH ORDINALITY p(v, n) "
                        + "ORDER BY abs(CAST(p.v->>1 AS NUMERIC)) DESC, p.n LIMIT 1) END "
                        + "FROM scale_history_events e JOIN scale_history_curves c ON " + SAME_TRIP + " WHERE e.id = ? ORDER BY c.id LIMIT 1",
                (rs, i) -> new Found(rs.getTimestamp(1).toLocalDateTime(), rs.getTimestamp(2).toLocalDateTime(), rs.getString(3),
                        rs.getString(4), rs.getLong(5), rs.getObject(8) == null ? millis(rs, 6, 7) : rs.getLong(8)), readingId);
        if (found.isEmpty()) return null;
        Found f = found.get(0);
        long length = Duration.between(f.start(), f.end()).toMillis();
        // 位置は「その行の乗り始めから何ミリ秒か」で言う（時計のずれが混ざらない）。終わりは別の便で届くことがあり、ずれの分だけはみ出しうるので収める
        List<Hold> holds = jdbc.query("SELECT e.trip_started_at, e.started_at, e.ended_at FROM scale_history_events e "
                        + "JOIN scale_history_curves c ON " + SAME_TRIP + " WHERE c.agent_uuid = ? AND c.agent_trip_ms = ? "
                        + "AND e.source = 'truck' AND e.started_at BETWEEN ? AND ? AND e.kind = 'STABLE' AND e.ended_at IS NOT NULL ORDER BY e.started_at",
                (rs, i) -> new Hold(clamp(millis(rs, 1, 2), length), clamp(millis(rs, 1, 3), length)),
                f.agent(), f.tripMs(), Timestamp.valueOf(f.start().minusMinutes(10)), Timestamp.valueOf(f.end().plusMinutes(10)));
        return new Curve(f.start(), f.end(), f.points(), holds, clamp(f.at(), length));
    }

    /** 曲線の在る読数 */
    private Set<Long> withCurve(Collection<Long> eventIds) {
        return new HashSet<>(jdbc.queryForList("SELECT e.id FROM scale_history_events e JOIN scale_history_curves c ON " + SAME_TRIP
                + " WHERE e.id IN (" + marks(eventIds) + ")", Long.class, eventIds.toArray()));
    }

    /** 同じ記録機の同じ乗り降り。読数の時刻から直した分（clock_skew_ms）を戻すと、記録機の時計での乗り始めになる */
    private static final String SAME_TRIP = "c.agent_uuid = e.agent_uuid AND c.source = e.source AND c.agent_trip_ms = "
            + "CAST(round(extract(epoch FROM e.trip_started_at AT TIME ZONE 'Asia/Tokyo') * 1000) AS BIGINT) - COALESCE(e.clock_skew_ms, 0)";

    private static long millis(ResultSet rs, int from, int to) throws SQLException {
        return Duration.between(rs.getTimestamp(from).toLocalDateTime(), rs.getTimestamp(to).toLocalDateTime()).toMillis();
    }

    private static long clamp(long ms, long max) {
        return Math.max(0, Math.min(ms, max));
    }

    /**
     * 期間内の切れ目。繋がりの間に加え、伝票を切っていたのに繋がっていない分も言う（線が抜けたまま営業が終わる日を隠さない）。
     * 最初の繋がりの前は伝票がそれより前にある日だけ開店から・最後の後は最後の伝票まで。繋がりも伝票も無ければ休みなので言わない。
     * 電源を落とした夜は伝票が無いので言わない。記録が始まる前の日と、消した日は分からないので足さない。
     */
    public Map<LocalDate, List<Gap>> gaps(LocalDate from, LocalDate to) {
        record Span(LocalDateTime s, LocalDateTime e) {}
        List<Span> spans = jdbc.query("SELECT started_at, ended_at FROM scale_history_spans WHERE source = 'truck' AND ended_at >= ? AND started_at < ? ORDER BY started_at",
                (rs, i) -> new Span(rs.getTimestamp(1).toLocalDateTime(), rs.getTimestamp(2).toLocalDateTime()),
                Timestamp.valueOf(from.atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
        Map<LocalDate, List<Gap>> out = new LinkedHashMap<>();
        Map<LocalDate, LocalDateTime> lastEnd = new HashMap<>();
        Map<LocalDate, LocalDateTime> firstStart = new HashMap<>();
        for (Span sp : spans) {
            // 繋がりは日を跨ぐ（夜通し繋いだまま）。その日の分へ切ってから数える
            LocalDate last = sp.e().toLocalDate().isAfter(to) ? to : sp.e().toLocalDate();
            for (LocalDate day = sp.s().toLocalDate().isBefore(from) ? from : sp.s().toLocalDate(); !day.isAfter(last); day = day.plusDays(1)) {
                LocalDateTime dayStart = day.atStartOfDay();
                LocalDateTime dayEnd = day.plusDays(1).atStartOfDay();
                LocalDateTime s = sp.s().isBefore(dayStart) ? dayStart : sp.s();
                LocalDateTime e = sp.e().isAfter(dayEnd) ? dayEnd : sp.e();
                LocalDateTime prev = lastEnd.get(day);
                if (prev != null && Duration.between(prev, s).compareTo(GAP_MIN) >= 0) {
                    int minutes = (int) Math.ceil(Duration.between(prev, s).toSeconds() / 60.0);
                    out.computeIfAbsent(day, x -> new ArrayList<>()).add(new Gap(prev, s, minutes));
                }
                if (prev == null || e.isAfter(prev)) lastEnd.put(day, e);
                firstStart.putIfAbsent(day, s);
            }
        }
        addOutsideSpans(out, firstStart, lastEnd, from, to);
        return out;
    }

    private void addOutsideSpans(Map<LocalDate, List<Gap>> out, Map<LocalDate, LocalDateTime> firstStart, Map<LocalDate, LocalDateTime> lastEnd,
                                 LocalDate from, LocalDate to) {
        LocalDate start = jdbc.queryForObject("SELECT CAST(min(started_at) AS DATE) FROM scale_history_events WHERE source = 'truck'", LocalDate.class);
        LocalDate startSpan = jdbc.queryForObject("SELECT CAST(min(started_at) AS DATE) FROM scale_history_spans WHERE source = 'truck'", LocalDate.class);
        if (startSpan != null && (start == null || startSpan.isBefore(start))) start = startSpan;
        if (start == null) return;
        LocalDate recordStart = start;
        List<Object[]> purges = jdbc.query("SELECT from_day, to_day FROM scale_history_purges WHERE kind <> 'SETTING' AND to_day >= ?",
                (rs, i) -> new Object[]{rs.getObject(1, LocalDate.class), rs.getObject(2, LocalDate.class)}, Date.valueOf(from));
        LocalDateTime now = LocalDateTime.ofInstant(hub.now(), JstBusinessDate.ZONE);
        ScaleReadingHub.Reading live = hub.current(TRUCK);
        boolean connected = live != null && ScaleReadingHub.connected(live, hub.now());
        jdbc.query("SELECT CAST(transaction_date AS DATE) d, min(transaction_date) a, max(transaction_date) z FROM slips "
                        + "WHERE status <> 'VOID' AND COALESCE(is_test, FALSE) = FALSE AND transaction_date >= ? AND transaction_date < ? GROUP BY 1",
                (ResultSet rs) -> {
                    LocalDate day = rs.getObject("d", LocalDate.class);
                    if (day.isBefore(recordStart)) return;
                    if (purges.stream().anyMatch(p -> !day.isAfter((LocalDate) p[1]) && (p[0] == null || !day.isBefore((LocalDate) p[0])))) return;
                    LocalDateTime firstSlip = rs.getTimestamp("a").toLocalDateTime();
                    LocalDateTime lastSlip = rs.getTimestamp("z").toLocalDateTime();
                    LocalDateTime open = day.atTime(OPEN);
                    LocalDateTime first = firstStart.get(day);
                    boolean firstDay = day.equals(recordStart);
                    List<Gap> extra = new ArrayList<>();
                    if (first == null) {
                        if (!firstDay) addGap(extra, open, lastSlip);
                    } else {
                        if (!firstDay && firstSlip.isBefore(first)) addGap(extra, open, first);
                        // 今も繋がっている日の最後の繋がりは、まだ届いていない分があるだけ
                        if (!(connected && day.equals(now.toLocalDate()))) addGap(extra, lastEnd.get(day), lastSlip);
                    }
                    if (extra.isEmpty()) return;
                    List<Gap> all = new ArrayList<>(out.getOrDefault(day, List.of()));
                    all.addAll(extra);
                    all.sort(Comparator.comparing(Gap::from));
                    out.put(day, all);
                }, Timestamp.valueOf(from.atStartOfDay()), Timestamp.valueOf(to.plusDays(1).atStartOfDay()));
    }

    private static void addGap(List<Gap> into, LocalDateTime a, LocalDateTime b) {
        if (Duration.between(a, b).compareTo(GAP_MIN) >= 0) {
            into.add(new Gap(a, b, (int) Math.ceil(Duration.between(a, b).toSeconds() / 60.0)));
        }
    }
}
