package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/**
 * 開単の操作の軌跡（V172 {@code pc_trace_events} / {@code pc_trace_settings}）。
 *
 * <p>🔴 この表は客の資料を原样で持つ（大王 Q1）。読み出しは ADMIN の 1 本（{@link #byTrace}）だけ。
 * 時刻は応用側が JST で書く（RDS は UTC・DB DEFAULT を置かない）。</p>
 */
@Repository
public class PcTraceRepository {
    private final JdbcTemplate jdbc;

    public PcTraceRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /** 書き込む 1 件（Service が切り詰めと検査を済ませた後の形）。{@code metaJson} は JSON 文字列 */
    public record Row(UUID eventUid, UUID traceId, String pcTabKey, Long slipId, UUID counterSessionId,
                      boolean isTest, String operatorLoginCode, UUID browserId, String appVersion,
                      String eventType, String target, String field, String valueSource, String valueBefore,
                      String valueAfter, String metaJson, Integer dwellMs, long clientTs,
                      LocalDateTime occurredAt, LocalDateTime receivedAt) { }

    /** 読み出した 1 件 */
    public record Stored(long id, Row row) { }

    /** 記録の開関と保存日数。{@code updatedBy}/{@code updatedAt} が null = 初期値のまま誰も変えていない */
    public record Settings(boolean enabled, int retentionDays, LocalDateTime updatedAt, String updatedBy) { }

    private static final String SELECT_COLUMNS = """
            id, event_uid, trace_id, pc_tab_key, slip_id, counter_session_id, is_test, operator_login_code,
            browser_id, app_version, event_type, target, field, value_source, value_before, value_after,
            meta::text AS meta_text, dwell_ms, client_ts, occurred_at, received_at
            """;

    /** 再送（弱電波での二重送信）は event_uid で黙って捨てる。返すのは実際に入った件数 */
    public int insertAll(List<Row> rows) {
        int[][] counts = jdbc.batchUpdate("""
                INSERT INTO pc_trace_events
                  (event_uid, trace_id, pc_tab_key, slip_id, counter_session_id, is_test, operator_login_code,
                   browser_id, app_version, event_type, target, field, value_source, value_before, value_after,
                   meta, dwell_ms, client_ts, occurred_at, received_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CAST(? AS jsonb), ?, ?, ?, ?)
                ON CONFLICT (event_uid) DO NOTHING
                """, rows, 200, (ps, r) -> {
            ps.setObject(1, r.eventUid());
            ps.setObject(2, r.traceId());
            ps.setString(3, r.pcTabKey());
            ps.setObject(4, r.slipId());
            ps.setObject(5, r.counterSessionId());
            ps.setBoolean(6, r.isTest());
            ps.setString(7, r.operatorLoginCode());
            ps.setObject(8, r.browserId());
            ps.setString(9, r.appVersion());
            ps.setString(10, r.eventType());
            ps.setString(11, r.target());
            ps.setString(12, r.field());
            ps.setString(13, r.valueSource());
            ps.setString(14, r.valueBefore());
            ps.setString(15, r.valueAfter());
            ps.setString(16, r.metaJson());   // null は SQL の NULL（CAST(NULL AS jsonb)）
            ps.setObject(17, r.dwellMs());
            ps.setLong(18, r.clientTs());
            ps.setTimestamp(19, Timestamp.valueOf(r.occurredAt()));
            ps.setTimestamp(20, Timestamp.valueOf(r.receivedAt()));
        });
        int n = 0;
        for (int[] batch : counts) for (int c : batch) n += Math.max(c, 0);
        return n;
    }

    /** 1 回の開単の全件。端末の時刻順（同刻は入った順） */
    public List<Stored> byTrace(UUID traceId) {
        return jdbc.query("SELECT " + SELECT_COLUMNS + " FROM pc_trace_events WHERE trace_id = ? "
                + "ORDER BY client_ts, id", (rs, n) -> new Stored(rs.getLong("id"), new Row(
                rs.getObject("event_uid", UUID.class), rs.getObject("trace_id", UUID.class),
                rs.getString("pc_tab_key"), rs.getObject("slip_id", Long.class),
                rs.getObject("counter_session_id", UUID.class), rs.getBoolean("is_test"),
                rs.getString("operator_login_code"), rs.getObject("browser_id", UUID.class),
                rs.getString("app_version"), rs.getString("event_type"), rs.getString("target"),
                rs.getString("field"), rs.getString("value_source"), rs.getString("value_before"),
                rs.getString("value_after"), rs.getString("meta_text"), rs.getObject("dwell_ms", Integer.class),
                rs.getLong("client_ts"), rs.getTimestamp("occurred_at").toLocalDateTime(),
                rs.getTimestamp("received_at").toLocalDateTime())), traceId);
    }

    public Settings loadSettings() {
        List<Settings> rows = jdbc.query(
                "SELECT enabled, retention_days, updated_at, updated_by FROM pc_trace_settings WHERE id = 1",
                (rs, n) -> new Settings(rs.getBoolean("enabled"), rs.getInt("retention_days"),
                        rs.getTimestamp("updated_at") == null ? null : rs.getTimestamp("updated_at").toLocalDateTime(),
                        rs.getString("updated_by")));
        // 単一行は V170 が入れる。無ければ既定（開・90 日）—— 設定が読めない日に記録を黙って止めない
        return rows.isEmpty() ? new Settings(true, 90, null, null) : rows.get(0);
    }

    public void updateSettings(boolean enabled, int retentionDays, String updatedBy, LocalDateTime at) {
        jdbc.update("""
                INSERT INTO pc_trace_settings (id, enabled, retention_days, updated_by, updated_at)
                VALUES (1, ?, ?, ?, ?)
                ON CONFLICT (id) DO UPDATE SET enabled = EXCLUDED.enabled, retention_days = EXCLUDED.retention_days,
                  updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at
                """, enabled, retentionDays, updatedBy, Timestamp.valueOf(at));
    }

    /** 発生時刻（索引あり。受信の 10 分以内に丸め済み）が {@code cutoff} より前の件を消す。返すのは消した件数 */
    public int deleteOccurredBefore(LocalDateTime cutoff) {
        return jdbc.update("DELETE FROM pc_trace_events WHERE occurred_at < ?", Timestamp.valueOf(cutoff));
    }

    /**
     * 顧客の伝票（{@code slips.customer_id}）に紐付いた軌跡を、<b>同じ trace_id の保存前の件（slip_id が NULL・
     * 入力した名前や住所を含む）ごと</b>消す。
     */
    public int deleteBySlipsOfCustomer(long customerId) {
        return jdbc.update("DELETE FROM pc_trace_events WHERE trace_id IN "
                + "(SELECT DISTINCT trace_id FROM pc_trace_events WHERE slip_id IN "
                + "(SELECT id FROM slips WHERE customer_id = ?))", customerId);
    }
}
