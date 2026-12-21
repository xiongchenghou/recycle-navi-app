package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.JstBusinessDate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;

/**
 * 秤の横の機械（代理）が手元に残した記録を受ける（裁定 229〔仮番〕）。
 *
 * <p>何度送られても 1 行（{@code agent_uuid} + {@code agent_uid}）。2 回目以降に動くのは終わりの時刻だけで、
 * 値と開始時刻は最初に受けた時のまま（DB の trigger も止める）。</p>
 *
 * <p>壊れた行が 1 つあっても便ごと拒まない（拒むと代理が同じ便を永久に送り続け、後の行まで届かなくなる）。
 * その行は数えて WARN し、代理の手元に残る。</p>
 */
@Service
public class ScaleHistoryIngestService {
    private static final Logger log = LoggerFactory.getLogger(ScaleHistoryIngestService.class);
    /** 通信の揺れ。これ以下なら代理の時計をそのまま信じる */
    static final long SKEW_IGNORE_MS = 2_000;
    private static final long FUTURE_LIMIT_MS = 86_400_000;
    private static final Instant TOO_OLD = Instant.parse("2026-01-01T00:00:00Z");
    private static final BigDecimal VALUE_LIMIT = new BigDecimal("1000000");
    /** 代理の上限（journal.py の CURVE_MAX_POINTS）より広く取る */
    private static final int CURVE_MAX_POINTS = 5_000;
    private static final Set<String> KINDS = Set.of("STABLE", "PEAK");

    public record EventRow(Long uid, String source, String kind, BigDecimal value, Long tripStartedMs, Long startedMs, Long endedMs) {}
    public record SpanRow(Long uid, String source, Long startedMs, Long endedMs) {}
    /** 一度の乗り降りの重さの動き（V239〔仮番〕）。{@code points}＝[[乗り始めからのミリ秒, kg], …] */
    public record CurveRow(Long uid, String source, Long tripStartedMs, Long endedMs, List<List<BigDecimal>> points) {}
    public record DayCount(LocalDate day, String source, Integer count) {}
    public record Batch(String agentUuid, String agentId, Long agentNowMs, Integer pending, Long appliedPurgeId,
                        List<EventRow> events, List<SpanRow> spans, List<DayCount> dayCounts, List<CurveRow> curves) {}
    /** 代理が手元から消す範囲。{@code purgedAtMs} より後の行は消さない（今日を消した後に来た車） */
    public record Purge(long id, LocalDate fromDay, LocalDate toDay, long purgedAtMs) {}
    /** {@code curves}＝この便で片付いた曲線の数（断った分も含む）。この鍵が在ること自体が「曲線を受けられる」の印で、代理はこれを見てから送り始める */
    public record Result(int accepted, int rejected, long skewMs, List<Purge> purges, int curves) {}

    private final ScaleReadingHub hub;
    private final JdbcTemplate jdbc;

    public ScaleHistoryIngestService(ScaleReadingHub hub, JdbcTemplate jdbc) {
        this.hub = hub;
        this.jdbc = jdbc;
    }

    @Transactional
    public Result ingest(Batch b) {
        Instant now = hub.now();
        LocalDateTime nowJst = jst(now);
        long rawSkew = now.toEpochMilli() - b.agentNowMs();
        long skew = Math.abs(rawSkew) <= SKEW_IGNORE_MS ? 0 : rawSkew;
        int accepted = 0;
        int rejected = 0;
        String agentId = cut(b.agentId());
        List<Purge> purges = purges();

        for (EventRow e : nullSafe(b.events())) {
            if (!valid(e, now, skew)) {
                rejected++;
                continue;
            }
            if (purged(purges, e.startedMs(), skew)) {
                accepted++; // 消した範囲の行は受けたことにして入れない（手元からも消える）
                continue;
            }
            jdbc.update("INSERT INTO scale_history_events (source, kind, value, trip_started_at, started_at, ended_at, agent_id, "
                            + "agent_uuid, agent_uid, clock_skew_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) "
                            + "ON CONFLICT (agent_uuid, agent_uid) WHERE agent_uuid IS NOT NULL DO UPDATE SET "
                            + "ended_at = GREATEST(scale_history_events.started_at, EXCLUDED.ended_at) "
                            + "WHERE EXCLUDED.ended_at IS NOT NULL",
                    e.source(), e.kind(), e.value(), ts(e.tripStartedMs(), skew), ts(e.startedMs(), skew),
                    e.endedMs() == null ? null : ts(e.endedMs(), skew), agentId, b.agentUuid(), e.uid(), (int) skew);
            accepted++;
        }
        for (SpanRow s : nullSafe(b.spans())) {
            if (!valid(s, now, skew)) {
                rejected++;
                continue;
            }
            if (purged(purges, s.startedMs(), skew)) {
                accepted++;
                continue;
            }
            jdbc.update("INSERT INTO scale_history_spans (source, started_at, ended_at, agent_id, agent_uuid, agent_uid) "
                            + "VALUES (?, ?, ?, ?, ?, ?) "
                            + "ON CONFLICT (agent_uuid, agent_uid) WHERE agent_uuid IS NOT NULL DO UPDATE SET "
                            + "ended_at = GREATEST(scale_history_spans.started_at, EXCLUDED.ended_at)",
                    s.source(), ts(s.startedMs(), skew), ts(s.endedMs(), skew), agentId, b.agentUuid(), s.uid());
            accepted++;
        }
        for (CurveRow c : nullSafe(b.curves())) {
            if (!valid(c, now, skew)) {
                rejected++;
                continue;
            }
            if (purged(purges, c.tripStartedMs(), skew)) continue;
            jdbc.update("INSERT INTO scale_history_curves (source, trip_started_at, ended_at, points, agent_uuid, agent_uid, agent_trip_ms) "
                            + "VALUES (?, ?, ?, CAST(? AS JSONB), ?, ?, ?) ON CONFLICT (agent_uuid, agent_uid) DO NOTHING",
                    c.source(), ts(c.tripStartedMs(), skew), ts(c.endedMs(), skew), json(c.points()), b.agentUuid(), c.uid(), c.tripStartedMs());
        }
        jdbc.update("INSERT INTO scale_history_agents (agent_uuid, agent_id, last_seen_at, last_skew_ms, pending_count) "
                        + "VALUES (?, ?, ?, ?, ?) ON CONFLICT (agent_uuid) DO UPDATE SET agent_id = EXCLUDED.agent_id, "
                        + "last_seen_at = EXCLUDED.last_seen_at, last_skew_ms = EXCLUDED.last_skew_ms, pending_count = EXCLUDED.pending_count",
                b.agentUuid(), agentId, Timestamp.valueOf(nowJst), (int) rawSkew, b.pending() == null ? 0 : b.pending());
        for (DayCount c : nullSafe(b.dayCounts())) {
            if (c.day() == null || c.count() == null || !ScaleReadingHub.SOURCES.contains(c.source())) continue;
            jdbc.update("INSERT INTO scale_history_agent_counts (agent_uuid, day, source, count, updated_at) VALUES (?, ?, ?, ?, ?) "
                            + "ON CONFLICT (agent_uuid, day, source) DO UPDATE SET count = EXCLUDED.count, updated_at = EXCLUDED.updated_at",
                    b.agentUuid(), Date.valueOf(c.day()), c.source(), c.count(), Timestamp.valueOf(nowJst));
        }
        if (rejected > 0) log.warn("秤の記録: 受け取れない行 {} 件 agent={}", rejected, agentId);
        long applied = b.appliedPurgeId() == null ? 0 : b.appliedPurgeId();
        return new Result(accepted, rejected, rawSkew, purges.stream().filter(p -> p.id() > applied).toList(),
                nullSafe(b.curves()).size());
    }

    private List<Purge> purges() {
        return jdbc.query("SELECT id, from_day, to_day, purged_at FROM scale_history_purges WHERE kind <> 'SETTING' ORDER BY id", (rs, i) -> new Purge(
                rs.getLong("id"),
                rs.getObject("from_day", LocalDate.class),
                rs.getObject("to_day", LocalDate.class),
                rs.getTimestamp("purged_at").toLocalDateTime().atZone(JstBusinessDate.ZONE).toInstant().toEpochMilli()));
    }

    private static boolean purged(List<Purge> purges, long startedMs, long skew) {
        long at = startedMs + skew;
        LocalDate day = jst(Instant.ofEpochMilli(at)).toLocalDate();
        for (Purge p : purges) {
            if (at <= p.purgedAtMs() && !day.isAfter(p.toDay()) && (p.fromDay() == null || !day.isBefore(p.fromDay()))) return true;
        }
        return false;
    }

    private static boolean valid(EventRow e, Instant now, long skew) {
        return e != null && e.uid() != null && ScaleReadingHub.SOURCES.contains(e.source()) && KINDS.contains(e.kind())
                && e.value() != null && e.value().abs().compareTo(VALUE_LIMIT) < 0 && e.value().scale() <= 3
                && sane(e.startedMs(), now, skew) && sane(e.tripStartedMs(), now, skew)
                && (e.endedMs() == null || sane(e.endedMs(), now, skew));
    }

    private static boolean valid(SpanRow s, Instant now, long skew) {
        return s != null && s.uid() != null && ScaleReadingHub.SOURCES.contains(s.source())
                && sane(s.startedMs(), now, skew) && sane(s.endedMs(), now, skew);
    }

    private static boolean valid(CurveRow c, Instant now, long skew) {
        if (c == null || c.uid() == null || !ScaleReadingHub.SOURCES.contains(c.source()) || !sane(c.tripStartedMs(), now, skew)
                || !sane(c.endedMs(), now, skew) || c.endedMs() < c.tripStartedMs()
                || c.points() == null || c.points().isEmpty() || c.points().size() > CURVE_MAX_POINTS) return false;
        return c.points().stream().allMatch(p -> p != null && p.size() == 2 && p.get(0) != null && p.get(1) != null
                && p.get(0).signum() >= 0 && p.get(0).longValue() <= c.endedMs() - c.tripStartedMs() + 1 && p.get(1).abs().compareTo(VALUE_LIMIT) < 0);
    }

    private static String json(List<List<BigDecimal>> points) {
        return points.stream().map(p -> "[" + p.get(0).longValue() + "," + p.get(1).toPlainString() + "]")
                .collect(java.util.stream.Collectors.joining(",", "[", "]"));
    }

    private static boolean sane(Long ms, Instant now, long skew) {
        if (ms == null) return false;
        Instant at = Instant.ofEpochMilli(ms + skew);
        return at.isAfter(TOO_OLD) && at.toEpochMilli() <= now.toEpochMilli() + FUTURE_LIMIT_MS;
    }

    private static Timestamp ts(long ms, long skew) {
        return Timestamp.valueOf(jst(Instant.ofEpochMilli(ms + skew)));
    }

    private static LocalDateTime jst(Instant at) {
        return LocalDateTime.ofInstant(at, JstBusinessDate.ZONE);
    }

    private static String cut(String s) {
        return s == null ? null : s.substring(0, Math.min(64, s.length()));
    }

    private static <T> List<T> nullSafe(List<T> l) {
        return l == null ? List.of() : l;
    }
}
