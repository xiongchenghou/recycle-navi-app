package com.scrapmetalrecycling.mapper;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** 受付 OCR 端末の画面の束（V156 {@code counter_screen_chunks}）。payload は gzip のまま出し入れする */
@Repository
public class CounterScreenRepository {
    private final JdbcTemplate jdbc;

    public CounterScreenRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record Chunk(long id, UUID deviceId, String deviceName, UUID pageId, int seq, boolean hasFullSnapshot,
                        long firstTs, long lastTs, String encoding, byte[] payload, LocalDateTime receivedAt) { }

    public record ActiveDevice(UUID deviceId, String deviceName, UUID pageId, LocalDateTime lastReceivedAt) { }

    public record PageSummary(UUID pageId, UUID deviceId, String deviceName, long firstTs, long lastTs,
                              int chunks, long bytes) { }

    private static final String COLS = "id, device_id, device_name, page_id, seq, has_full_snapshot, first_ts, last_ts, encoding, payload, received_at";

    private static Chunk map(java.sql.ResultSet rs) throws java.sql.SQLException {
        return new Chunk(rs.getLong("id"), rs.getObject("device_id", UUID.class), rs.getString("device_name"),
                rs.getObject("page_id", UUID.class), rs.getInt("seq"), rs.getBoolean("has_full_snapshot"),
                rs.getLong("first_ts"), rs.getLong("last_ts"), rs.getString("encoding"), rs.getBytes("payload"),
                rs.getTimestamp("received_at").toLocalDateTime());
    }

    /** 同じ (page_id, seq) の再送は黙って捨てる（弱電波での二重送信） */
    public int insert(UUID deviceId, String deviceName, UUID pageId, int seq, boolean hasFullSnapshot,
                      long firstTs, long lastTs, String encoding, byte[] payload, boolean liveOnly, LocalDateTime receivedAt) {
        return jdbc.update("""
                INSERT INTO counter_screen_chunks
                  (device_id, device_name, page_id, seq, has_full_snapshot, first_ts, last_ts, encoding, payload, live_only, received_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (page_id, seq) DO NOTHING
                """, deviceId, deviceName, pageId, seq, hasFullSnapshot, firstTs, lastTs, encoding, payload, liveOnly, receivedAt);
    }

    /** 容量の上限中に生中継のためだけに置いた束を消す */
    public int deleteLiveOnlyBefore(LocalDateTime cutoff) {
        return jdbc.update("DELETE FROM counter_screen_chunks WHERE live_only AND received_at < ?", cutoff);
    }

    /** 回放の控え（V156 {@code counter_screen_replay_audit}）。失敗したら例外のまま上へ —— 回放を返さない */
    public void insertReplayAudit(UUID pageId, long fromTs, long toTs, long viewerId, String viewerLoginCode,
                                  String viewerName, LocalDateTime viewedAt) {
        jdbc.update("""
                INSERT INTO counter_screen_replay_audit
                  (page_id, from_ts, to_ts, viewer_id, viewer_login_code, viewer_name, viewed_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, pageId, fromTs, toTs, viewerId, viewerLoginCode, viewerName, viewedAt);
    }

    public List<ActiveDevice> activeSince(LocalDateTime since) {
        return jdbc.query("""
                SELECT DISTINCT ON (device_id) device_id, device_name, page_id, received_at
                FROM counter_screen_chunks WHERE received_at >= ?
                ORDER BY device_id, id DESC
                """, (rs, n) -> new ActiveDevice(rs.getObject("device_id", UUID.class), rs.getString("device_name"),
                rs.getObject("page_id", UUID.class), rs.getTimestamp("received_at").toLocalDateTime()), since);
    }

    /** この端末の最新の頁で、最後に全体スナップショットを持つ束の id */
    public Optional<Long> latestFullSnapshotId(UUID deviceId) {
        return jdbc.query("""
                SELECT c.id FROM counter_screen_chunks c
                WHERE c.device_id = ? AND c.has_full_snapshot
                  AND c.page_id = (SELECT page_id FROM counter_screen_chunks WHERE device_id = ? ORDER BY id DESC LIMIT 1)
                ORDER BY c.id DESC LIMIT 1
                """, (rs, n) -> rs.getLong(1), deviceId, deviceId).stream().findFirst();
    }

    public List<Chunk> fromId(UUID deviceId, long fromIdInclusive, int limit) {
        return jdbc.query("SELECT " + COLS + " FROM counter_screen_chunks WHERE device_id = ? AND id >= ? ORDER BY id LIMIT ?",
                (rs, n) -> map(rs), deviceId, fromIdInclusive, limit);
    }

    public List<PageSummary> pagesBetween(LocalDateTime from, LocalDateTime to) {
        return jdbc.query("""
                SELECT page_id, MIN(device_id::text) AS device_id, MAX(device_name) AS device_name,
                       MIN(first_ts) AS first_ts, MAX(last_ts) AS last_ts, COUNT(*) AS chunks,
                       SUM(octet_length(payload)) AS bytes
                FROM counter_screen_chunks WHERE NOT live_only AND received_at >= ? AND received_at < ?
                GROUP BY page_id ORDER BY MIN(first_ts) DESC
                """, (rs, n) -> new PageSummary(rs.getObject("page_id", UUID.class),
                UUID.fromString(rs.getString("device_id")), rs.getString("device_name"),
                rs.getLong("first_ts"), rs.getLong("last_ts"), rs.getInt("chunks"), rs.getLong("bytes")), from, to);
    }

    /**
     * 録画の一部。{@code fromTs} 以前で最後の全体スナップショットから、{@code toTs} までに始まった束。
     * 1 頁が一日中続くことがある（端末を朝開いたまま）ので、必ず時間で区切って読む。
     */
    public List<Chunk> pageWindow(UUID pageId, long fromTs, long toTs, int limit) {
        return jdbc.query("SELECT " + COLS + """
                 FROM counter_screen_chunks
                WHERE page_id = ? AND NOT live_only
                  AND seq >= COALESCE(
                        (SELECT MAX(seq) FROM counter_screen_chunks WHERE page_id = ? AND NOT live_only AND has_full_snapshot AND first_ts <= ?),
                        (SELECT MIN(seq) FROM counter_screen_chunks WHERE page_id = ? AND NOT live_only AND has_full_snapshot))
                  AND first_ts <= ?
                ORDER BY seq LIMIT ?
                """, (rs, n) -> map(rs), pageId, pageId, fromTs, pageId, toTs, limit);
    }

    /** V156 {@code counter_screen_settings}（単一行） */
    public record Settings(boolean enabled, long quotaBytes, LocalDateTime updatedAt, String updatedBy,
                           LocalDateTime lastPurgedAt, String lastPurgedBy, Long lastPurgedBytes) { }

    public Settings settings() {
        return jdbc.query("""
                SELECT enabled, quota_bytes, updated_at, updated_by, last_purged_at, last_purged_by, last_purged_bytes
                FROM counter_screen_settings WHERE id = 1
                """, (rs, n) -> new Settings(rs.getBoolean("enabled"), rs.getLong("quota_bytes"),
                ts(rs.getTimestamp("updated_at")), rs.getString("updated_by"),
                ts(rs.getTimestamp("last_purged_at")), rs.getString("last_purged_by"),
                (Long) rs.getObject("last_purged_bytes"))).stream().findFirst()
                // 行が消されていても録画は止めない（営業を止めない）。既定は移行の INSERT と同じ
                .orElse(new Settings(true, 2L * 1024 * 1024 * 1024, null, null, null, null, null));
    }

    public void updateSettings(boolean enabled, long quotaBytes, String by, LocalDateTime at) {
        int n = jdbc.update("""
                UPDATE counter_screen_settings SET enabled = ?, quota_bytes = ?, updated_by = ?, updated_at = ?
                WHERE id = 1
                """, enabled, quotaBytes, by, at);
        if (n == 0) {
            jdbc.update("""
                    INSERT INTO counter_screen_settings (id, enabled, quota_bytes, updated_by, updated_at)
                    VALUES (1, ?, ?, ?, ?)
                    """, enabled, quotaBytes, by, at);
        }
    }

    public void recordPurge(String by, LocalDateTime at, long bytes) {
        jdbc.update("""
                UPDATE counter_screen_settings SET last_purged_by = ?, last_purged_at = ?, last_purged_bytes = ?
                WHERE id = 1
                """, by, at, bytes);
    }

    /**
     * 録画の使用量（payload の合計バイト）。{@code octet_length} は TOAST を展開せずに長さだけ読むので、
     * 行数が増えても中身は運ばない
     */
    public long usedBytes() {
        Long v = jdbc.queryForObject("SELECT COALESCE(SUM(octet_length(payload)), 0) FROM counter_screen_chunks WHERE NOT live_only", Long.class);
        return v == null ? 0 : v;
    }

    /** 消した束の合計バイトを返す（控え用） */
    public long deleteReceivedBeforeReturningBytes(LocalDateTime cutoff) {
        Long v = jdbc.queryForObject("""
                WITH d AS (DELETE FROM counter_screen_chunks WHERE received_at < ? RETURNING octet_length(payload) AS b)
                SELECT COALESCE(SUM(b), 0) FROM d
                """, Long.class, cutoff);
        return v == null ? 0 : v;
    }

    private static LocalDateTime ts(java.sql.Timestamp t) {
        return t == null ? null : t.toLocalDateTime();
    }

    public int deleteReceivedBefore(LocalDateTime cutoff) {
        return jdbc.update("DELETE FROM counter_screen_chunks WHERE received_at < ?", cutoff);
    }
}
