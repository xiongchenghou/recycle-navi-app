package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

/**
 * {@link LookupDeviceRepository} の本物（V98 の 2 表）。
 *
 * <p>{@code JdbcTemplate} 直書きは V74 {@code CustomerIdDocumentService} の前例に倣う。
 * 時刻は<b>必ずアプリから渡す</b>（列に DB DEFAULT が無い —— RDS は UTC）。</p>
 */
@Repository
public class JdbcLookupDeviceRepository implements LookupDeviceRepository {

    private static final String CODE_COLUMNS =
            "id, code_hash, device_label, issued_by, issued_at, expires_at, used_at, used_device_id";
    private static final String DEVICE_COLUMNS =
            "id, label, token_hash, activated_at, activated_ip, last_seen_at, request_count, revoked_at, revoked_by, "
            + "activated_user_agent, last_seen_ip, issued_by";

    private static final RowMapper<CodeRow> CODE = (rs, i) -> new CodeRow(
            rs.getLong("id"), rs.getString("code_hash"), rs.getString("device_label"), rs.getString("issued_by"),
            local(rs, "issued_at"), local(rs, "expires_at"), local(rs, "used_at"),
            (Long) rs.getObject("used_device_id"));

    private static final RowMapper<DeviceRow> DEVICE = (rs, i) -> new DeviceRow(
            rs.getLong("id"), rs.getString("label"), rs.getString("token_hash"),
            local(rs, "activated_at"), rs.getString("activated_ip"), local(rs, "last_seen_at"),
            rs.getLong("request_count"), local(rs, "revoked_at"), rs.getString("revoked_by"),
            rs.getString("activated_user_agent"), rs.getString("last_seen_ip"), rs.getString("issued_by"));

    private final JdbcTemplate jdbc;

    public JdbcLookupDeviceRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    @Override
    public long insertCode(String codeHash, String label, String issuedBy,
                           LocalDateTime issuedAt, LocalDateTime expiresAt) {
        Long id = jdbc.queryForObject(
                "INSERT INTO lookup_activation_codes (code_hash, device_label, issued_by, issued_at, expires_at) "
                        + "VALUES (?, ?, ?, ?, ?) RETURNING id",
                Long.class, codeHash, label, issuedBy, Timestamp.valueOf(issuedAt), Timestamp.valueOf(expiresAt));
        return id == null ? -1L : id;
    }

    @Override
    public Optional<CodeRow> findCodeByHash(String codeHash) {
        return jdbc.query("SELECT " + CODE_COLUMNS + " FROM lookup_activation_codes WHERE code_hash = ?",
                CODE, codeHash).stream().findFirst();
    }

    @Override
    public long insertDevice(String label, String tokenHash, LocalDateTime activatedAt, String ip,
                            String userAgent, String issuedBy) {
        Long id = jdbc.queryForObject(
                "INSERT INTO lookup_devices (label, token_hash, activated_at, activated_ip, request_count, "
                        + "activated_user_agent, last_seen_ip, issued_by) "
                        + "VALUES (?, ?, ?, ?, 0, ?, ?, ?) RETURNING id",
                Long.class, label, tokenHash, Timestamp.valueOf(activatedAt), ip, userAgent, ip, issuedBy);
        return id == null ? -1L : id;
    }

    @Override
    public boolean markCodeUsed(long codeId, long deviceId, LocalDateTime usedAt) {
        // used_at IS NULL を条件に入れる = ここに記録が残るのは「最初の 1 台」だけ（2 台目以降は 0 行更新で false）
        return jdbc.update("UPDATE lookup_activation_codes SET used_at = ?, used_device_id = ? "
                        + "WHERE id = ? AND used_at IS NULL",
                Timestamp.valueOf(usedAt), deviceId, codeId) == 1;
    }

    @Override
    public Optional<DeviceRow> findActiveDeviceByTokenHash(String tokenHash) {
        return jdbc.query("SELECT " + DEVICE_COLUMNS + " FROM lookup_devices "
                        + "WHERE token_hash = ? AND revoked_at IS NULL",
                DEVICE, tokenHash).stream().findFirst();
    }

    @Override
    public void touch(long deviceId, LocalDateTime at, String ip) {
        jdbc.update("UPDATE lookup_devices SET last_seen_at = ?, request_count = request_count + 1, "
                        + "last_seen_ip = COALESCE(?, last_seen_ip) WHERE id = ?",
                Timestamp.valueOf(at), ip, deviceId);
    }

    @Override
    public List<DeviceRow> listDevices() {
        return jdbc.query("SELECT " + DEVICE_COLUMNS + " FROM lookup_devices "
                + "ORDER BY revoked_at NULLS FIRST, activated_at DESC", DEVICE);
    }

    @Override
    public List<CodeRow> listPendingCodes(LocalDateTime now) {
        // 使用済みでも期限内なら「まだ使える」（2026-09-16 以降・1 枚で何台でも登録できる）
        return jdbc.query("SELECT " + CODE_COLUMNS + " FROM lookup_activation_codes "
                        + "WHERE expires_at > ? ORDER BY issued_at DESC",
                CODE, Timestamp.valueOf(now));
    }

    @Override
    public boolean revoke(long deviceId, String by, LocalDateTime at) {
        return jdbc.update("UPDATE lookup_devices SET revoked_at = ?, revoked_by = ? "
                        + "WHERE id = ? AND revoked_at IS NULL",
                Timestamp.valueOf(at), by, deviceId) == 1;
    }

    @Override
    public boolean resume(long deviceId) {
        // 停止中の行だけ戻す（いま動いている端末に空振りの UPDATE を当てない）
        return jdbc.update("UPDATE lookup_devices SET revoked_at = NULL, revoked_by = NULL "
                        + "WHERE id = ? AND revoked_at IS NOT NULL", deviceId) == 1;
    }

    @Override
    public boolean delete(long deviceId) {
        // 参照している側（使ったコード・ひかえ）は V98 で ON DELETE SET NULL にしてあるので、行が消えても帳面は壊れない
        return jdbc.update("DELETE FROM lookup_devices WHERE id = ?", deviceId) == 1;
    }

    private static LocalDateTime local(ResultSet rs, String column) throws SQLException {
        Timestamp ts = rs.getTimestamp(column);
        return ts == null ? null : ts.toLocalDateTime();
    }

    @Override
    public void insertEvent(Long deviceId, String deviceLabel, String kind, LocalDateTime at, String ip, String detail) {
        jdbc.update("INSERT INTO lookup_device_events (device_id, device_label, kind, at, ip, detail) "
                        + "VALUES (?, ?, ?, ?, ?, ?)",
                deviceId, deviceLabel, kind, Timestamp.valueOf(at), ip, detail);
    }

    private static final RowMapper<EventRow> EVENT = (rs, i) -> new EventRow(
            rs.getLong("id"),
            rs.getObject("device_id") == null ? null : rs.getLong("device_id"),
            rs.getString("device_label"), rs.getString("kind"),
            local(rs, "at"), rs.getString("ip"), rs.getString("detail"));

    @Override
    public List<EventRow> listEvents(Long deviceId, int limit) {
        int capped = Math.max(1, Math.min(limit, 200));
        if (deviceId == null) {
            return jdbc.query("SELECT id, device_id, device_label, kind, at, ip, detail FROM lookup_device_events "
                    + "ORDER BY at DESC, id DESC LIMIT " + capped, EVENT);
        }
        return jdbc.query("SELECT id, device_id, device_label, kind, at, ip, detail FROM lookup_device_events "
                + "WHERE device_id = ? ORDER BY at DESC, id DESC LIMIT " + capped, EVENT, deviceId);
    }
}
