package com.scrapmetalrecycling.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 固定端末の登録（V166）の店舗アプリ側（V212〔仮番〕）。当日の資格は無く、鍵そのものが資格。
 * 作廃・鍵の作り直しの瞬間にその端末の租約を放す —— 放さないと、作廃した PC が期限まで印刷を握り続ける。
 */
@Component
public class StoreTerminalPurpose implements RegisteredTerminalPurpose {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    /** 心跳がこれより古ければ「つながっていない」。租約の長さと同じ値（{@code StoreAgentService} と共有） */
    private final int leaseSeconds;

    public StoreTerminalPurpose(JdbcTemplate jdbc,
                                @Value("${app.store-agent.lease-seconds:45}") int leaseSeconds) {
        this.jdbc = jdbc;
        this.leaseSeconds = leaseSeconds;
    }

    @Override
    public String purpose() {
        return RegisteredTerminalService.STORE;
    }

    @Override
    public void onRevoked(UUID terminalId, String reason) {
        jdbc.update("DELETE FROM store_agent_module_leases WHERE terminal_id = ?", terminalId);
    }

    /** 店舗アプリに「今日だけ」は無い */
    @Override
    public List<TodayOnly> todayOnly() {
        return List.of();
    }

    @Override
    public boolean cutToday(UUID todayId, String actor) {
        return false;
    }

    @Override
    public Set<UUID> connected() {
        LocalDateTime threshold = LocalDateTime.now(JST).minusSeconds(leaseSeconds);
        return new HashSet<>(jdbc.queryForList("SELECT terminal_id FROM store_agent_settings WHERE last_heartbeat_at > ?",
                UUID.class, threshold));
    }

    @Override
    public Map<UUID, LocalDateTime> lastHeartbeats() {
        Map<UUID, LocalDateTime> out = new HashMap<>();
        jdbc.query("SELECT terminal_id, last_heartbeat_at FROM store_agent_settings WHERE last_heartbeat_at IS NOT NULL",
                rs -> { out.put(rs.getObject("terminal_id", UUID.class), rs.getObject("last_heartbeat_at", LocalDateTime.class)); });
        return out;
    }
}
