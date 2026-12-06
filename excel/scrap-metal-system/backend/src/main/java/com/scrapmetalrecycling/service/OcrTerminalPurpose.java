package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 固定端末の登録（V166）の OCR 側。当日の資格は {@code counter_devices}（営業の回に属する行）。
 * 登録端末の行は {@code registered_terminal_id} を持ち、今日だけの端末（6 桁で入った）は NULL。
 */
@Component
public class OcrTerminalPurpose implements RegisteredTerminalPurpose {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    /**
     * これより長く応答が無ければ「つながっていない」。🔴 送る門（{@code CounterSessionService.isOnline}）と<b>同じ設定値</b>
     * —— 別の秒数を持つと、送る釦はもう離線なのに帯と一覧は「つながっている」と言う窓ができる（#1002 Codex 指摘）
     */
    private final int offlineAfterSeconds;

    public OcrTerminalPurpose(JdbcTemplate jdbc,
                              @Value("${app.counter.offline-after-seconds:40}") int offlineAfterSeconds) {
        this.jdbc = jdbc;
        this.offlineAfterSeconds = offlineAfterSeconds;
    }

    @Override
    public String purpose() {
        return RegisteredTerminalService.OCR;
    }

    @Override
    public void onRevoked(UUID terminalId, String reason) {
        String by = reason == null ? "作廃" : (reason.length() <= 64 ? reason : reason.substring(0, 64));
        jdbc.update("UPDATE counter_devices SET status = 'REVOKED', revoked_at = ?, revoked_by = ? "
                + "WHERE registered_terminal_id = ? AND status = 'ACTIVE'", LocalDateTime.now(JST), by, terminalId);
    }

    @Override
    public List<TodayOnly> todayOnly() {
        LocalDateTime threshold = LocalDateTime.now(JST).minusSeconds(offlineAfterSeconds);
        return jdbc.query("SELECT d.id, d.device_name, d.issued_at, d.last_seen_at FROM counter_devices d "
                        + "JOIN counter_shifts sh ON sh.id = d.shift_id AND sh.purpose = 'OCR' AND sh.mode = 'LIVE' "
                        + "AND sh.closed_at IS NULL WHERE d.status = 'ACTIVE' AND d.registered_terminal_id IS NULL "
                        + "ORDER BY d.issued_at",
                (rs, n) -> {
                    LocalDateTime seen = rs.getObject("last_seen_at", LocalDateTime.class);
                    return new TodayOnly(rs.getObject("id", UUID.class), rs.getString("device_name"),
                            rs.getObject("issued_at", LocalDateTime.class), seen,
                            seen != null && seen.isAfter(threshold));
                });
    }

    @Override
    public boolean cutToday(UUID todayId, String actor) {
        int n = jdbc.update("UPDATE counter_devices d SET status = 'REVOKED', revoked_at = ?, revoked_by = ? "
                        + "FROM counter_shifts sh WHERE d.id = ? AND d.status = 'ACTIVE' AND d.registered_terminal_id IS NULL "
                        + "AND sh.id = d.shift_id AND sh.purpose = 'OCR' AND sh.mode = 'LIVE' AND sh.closed_at IS NULL",
                LocalDateTime.now(JST), actor == null ? "今すぐ切る" : actor, todayId);
        return n > 0;
    }

    @Override
    public Set<UUID> connected() {
        LocalDateTime threshold = LocalDateTime.now(JST).minusSeconds(offlineAfterSeconds);
        return new HashSet<>(jdbc.queryForList("SELECT DISTINCT d.registered_terminal_id FROM counter_devices d "
                        + "JOIN counter_shifts sh ON sh.id = d.shift_id AND sh.purpose = 'OCR' AND sh.closed_at IS NULL "
                        + "WHERE d.status = 'ACTIVE' AND d.registered_terminal_id IS NOT NULL AND d.last_seen_at > ?",
                UUID.class, threshold));
    }

    /** {@code CounterDeviceService.touch()} が書く心跳。回を問わず、その登録端末の行のうち最も新しいもの */
    @Override
    public Map<UUID, LocalDateTime> lastHeartbeats() {
        Map<UUID, LocalDateTime> out = new java.util.HashMap<>();
        jdbc.query("SELECT registered_terminal_id, MAX(last_seen_at) AS seen FROM counter_devices "
                        + "WHERE registered_terminal_id IS NOT NULL AND last_seen_at IS NOT NULL GROUP BY registered_terminal_id",
                rs -> { out.put(rs.getObject("registered_terminal_id", UUID.class), rs.getObject("seen", LocalDateTime.class)); });
        return out;
    }
}
