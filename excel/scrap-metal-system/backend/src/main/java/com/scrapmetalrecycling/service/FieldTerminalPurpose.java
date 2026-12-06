package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 固定端末の登録（V164）の外場側。当日の資格は {@code field_terminals}（外場の班次に属する行）。
 * 登録端末の行は {@code registered_terminal_id} を持ち、今日だけ・コードで入った端末は NULL。
 *
 * <p>🔴 外場の資格を止めるときは必ず {@link FieldRevocationService#revoke}（班次の行を押さえてから）。
 * 行の status を書き換えるだけだと、その端末が握っていた行の貸し出し（lease）が残り、PC が直せなくなる。</p>
 */
@Component
public class FieldTerminalPurpose implements RegisteredTerminalPurpose {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final FieldShiftService shifts;
    private final FieldRevocationService revocations;
    private final FieldTerminalPresence presence;

    public FieldTerminalPurpose(JdbcTemplate jdbc, FieldShiftService shifts, FieldRevocationService revocations,
                                FieldTerminalPresence presence) {
        this.jdbc = jdbc;
        this.shifts = shifts;
        this.revocations = revocations;
        this.presence = presence;
    }

    @Override
    public String purpose() {
        return RegisteredTerminalService.FIELD;
    }

    /** 作廃・鍵の作り直し: 開いている外場の班次に出ているその端末の資格を、同じトランザクションの中で外す */
    @Override
    @Transactional
    public void onRevoked(UUID terminalId, String reason) {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT t.id, t.shift_id FROM field_terminals t "
                + "JOIN counter_shifts s ON s.id = t.shift_id AND s.purpose = 'FIELD' AND s.closed_at IS NULL "
                + "WHERE t.registered_terminal_id = ? AND t.status = 'ACTIVE' ORDER BY t.shift_id, t.id", terminalId);
        for (Map<String, Object> r : rows) {
            UUID shift = (UUID) r.get("shift_id");
            try {
                shifts.lockOpen(shift);
            } catch (FieldProtocolException closedMeanwhile) {
                continue;   // 閉じた班次の端末は閉じたときに外れている
            }
            revocations.revoke(shift, (UUID) r.get("id"), "TERMINAL_REVOKED");
        }
    }

    @Override
    public List<TodayOnly> todayOnly() {
        long now = System.currentTimeMillis();
        return jdbc.query("SELECT t.id, t.terminal_label, t.issued_at_ms FROM field_terminals t "
                        + "JOIN counter_shifts s ON s.id = t.shift_id AND s.purpose = 'FIELD' AND s.mode = 'LIVE' "
                        + "AND s.closed_at IS NULL WHERE t.status = 'ACTIVE' AND t.registered_terminal_id IS NULL "
                        + "ORDER BY t.issued_at_ms",
                (rs, n) -> {
                    UUID id = rs.getObject("id", UUID.class);
                    Long seen = presence.lastSeenMs(id);
                    return new TodayOnly(id, rs.getString("terminal_label"), time(rs.getLong("issued_at_ms")),
                            seen == null ? null : time(seen), presence.connected(id, now));
                });
    }

    /** 今日だけの外場端末を今すぐ外す（登録端末はここでは外さない —— 作廃は管理者の口） */
    @Override
    @Transactional
    public boolean cutToday(UUID todayId, String actor) {
        List<UUID> shift = jdbc.queryForList("SELECT t.shift_id FROM field_terminals t "
                + "JOIN counter_shifts s ON s.id = t.shift_id AND s.purpose = 'FIELD' AND s.mode = 'LIVE' "
                + "AND s.closed_at IS NULL WHERE t.id = ? AND t.status = 'ACTIVE' AND t.registered_terminal_id IS NULL",
                UUID.class, todayId);
        if (shift.isEmpty()) return false;
        try {
            shifts.lockOpen(shift.getFirst());
        } catch (FieldProtocolException closedMeanwhile) {
            return false;
        }
        Integer still = jdbc.queryForObject("SELECT count(*) FROM field_terminals WHERE id = ? AND status = 'ACTIVE'",
                Integer.class, todayId);
        if (still == null || still == 0) return false;
        revocations.revoke(shift.getFirst(), todayId, "CUT_TODAY");
        return true;
    }

    @Override
    public Set<UUID> connected() {
        long now = System.currentTimeMillis();
        Set<UUID> out = new HashSet<>();
        jdbc.query("SELECT t.id, t.registered_terminal_id FROM field_terminals t "
                        + "JOIN counter_shifts s ON s.id = t.shift_id AND s.purpose = 'FIELD' AND s.closed_at IS NULL "
                        + "WHERE t.status = 'ACTIVE' AND t.registered_terminal_id IS NOT NULL",
                rs -> {
                    if (presence.connected(rs.getObject("id", UUID.class), now)) {
                        out.add(rs.getObject("registered_terminal_id", UUID.class));
                    }
                });
        return out;
    }

    /**
     * 登録端末ごとの最後の応答（PC の帯「最後の接続 昨日 17:40」）。外場は心跳の列を持たないので、
     * 当日の資格の行が入った時刻（issued_at_ms）とプロセスが覚えている応答（{@link FieldTerminalPresence}）の遅いほう。
     * 古い班の行も数える（昨日の最後の接続を出すため）—— 再起動後は入った時刻だけになる
     */
    @Override
    public Map<UUID, LocalDateTime> lastHeartbeats() {
        Map<UUID, Long> latest = new java.util.HashMap<>();
        jdbc.query("SELECT id, registered_terminal_id, issued_at_ms FROM field_terminals WHERE registered_terminal_id IS NOT NULL",
                rs -> {
                    Long seen = presence.lastSeenMs(rs.getObject("id", UUID.class));
                    long at = Math.max(rs.getLong("issued_at_ms"), seen == null ? 0 : seen);
                    latest.merge(rs.getObject("registered_terminal_id", UUID.class), at, Math::max);
                });
        Map<UUID, LocalDateTime> out = new java.util.HashMap<>();
        latest.forEach((k, v) -> out.put(k, time(v)));
        return out;
    }

    /**
     * 登録端末ごとに最後に名乗った前端の版（{@link FieldTerminalPresence#appVersion}）。
     * 1 台の登録端末は日ごとに資格の行を持つので、<b>最後に応答した行</b>の版を採る（昨日の古い版で今日を上書きしない）
     */
    @Override
    public Map<UUID, String> appVersions() {
        Map<UUID, Long> at = new java.util.HashMap<>();
        Map<UUID, String> out = new java.util.HashMap<>();
        jdbc.query("SELECT id, registered_terminal_id FROM field_terminals WHERE registered_terminal_id IS NOT NULL",
                rs -> {
                    UUID row = rs.getObject("id", UUID.class);
                    String v = presence.appVersion(row);
                    Long seen = presence.lastSeenMs(row);
                    if (v == null || seen == null) return;
                    UUID reg = rs.getObject("registered_terminal_id", UUID.class);
                    if (at.containsKey(reg) && at.get(reg) >= seen) return;
                    at.put(reg, seen);
                    out.put(reg, v);
                });
        return out;
    }

    private static LocalDateTime time(long ms) {
        return LocalDateTime.ofInstant(Instant.ofEpochMilli(ms), JST);
    }
}
