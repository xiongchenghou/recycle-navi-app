package com.scrapmetalrecycling.service;

import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Set;

/**
 * 受付（買取）の伝票を刷る時機（V230 仮番・大王 2026-11-24 問答卡）。
 *
 * <ul>
 *   <li>{@link #SIGNED}: 客が署名を終え、PC が今の明細を iPad へ送ってあれば刷る（既定）</li>
 *   <li>{@link #CONFIRMED}: 客が iPad で明細を確認してから刷る（2026-11-24 までの動き）</li>
 * </ul>
 * 全店で 1 つ・ADMIN だけが変える・変えたら記録を残す（誰が・いつ・何から何へ）。
 * PC は受付の行（{@link CounterSessionService.SessionRow#printTrigger}）で読むので、次の巡回で全 PC に効く。
 */
@Service
@RequiredArgsConstructor
public class CounterPrintSettingsService {

    public static final String SIGNED = "SIGNED";
    public static final String CONFIRMED = "CONFIRMED";
    public static final Set<String> TRIGGERS = Set.of(SIGNED, CONFIRMED);
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final int HISTORY_LIMIT = 20;

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;

    public record Change(String from, String to, LocalDateTime at, String by) {}

    public record State(String printTrigger, LocalDateTime updatedAt, String updatedBy, List<Change> history) {}

    /** いまの档。行が無い・知らない値は従来の {@link #CONFIRMED}（確認を待つ側）。受付の行と印刷の門が同じこれを読む */
    static String readTrigger(JdbcTemplate jdbc) {
        String read = jdbc.query("SELECT print_trigger FROM counter_print_settings WHERE id = 1",
                rs -> rs.next() ? rs.getString(1) : null);
        // Set.of は null を聞くと例外
        return read != null && TRIGGERS.contains(read) ? read : CONFIRMED;
    }

    @Transactional(readOnly = true)
    public State state() {
        var rows = jdbc.query("SELECT print_trigger, updated_at, updated_by FROM counter_print_settings WHERE id = 1",
                (rs, n) -> new Object[]{rs.getString(1), rs.getObject(2, LocalDateTime.class), rs.getString(3)});
        List<Change> history = jdbc.query("SELECT from_trigger, to_trigger, changed_at, changed_by "
                        + "FROM counter_print_settings_history ORDER BY changed_at DESC, id DESC LIMIT " + HISTORY_LIMIT,
                (rs, n) -> new Change(rs.getString(1), rs.getString(2), rs.getObject(3, LocalDateTime.class), rs.getString(4)));
        if (rows.isEmpty()) return new State(CONFIRMED, null, null, history);
        Object[] r = rows.getFirst();
        return new State((String) r[0], (LocalDateTime) r[1], (String) r[2], history);
    }

    /** 档を変える（ADMIN）。同じ档なら何も書かない。 */
    @Transactional
    public State update(String trigger, String actor) {
        if (trigger == null || !TRIGGERS.contains(trigger)) {
            throw new IllegalArgumentException("印刷の時機は「署名後」か「確認後」のどちらかで選んでください");
        }
        List<String> current = jdbc.queryForList(
                "SELECT print_trigger FROM counter_print_settings WHERE id = 1 FOR UPDATE", String.class);
        if (current.isEmpty()) throw new IllegalStateException("印刷の時機の設定がまだありません");
        String from = current.getFirst();
        if (!trigger.equals(from)) {
            LocalDateTime now = LocalDateTime.now(JST);
            jdbc.update("UPDATE counter_print_settings SET print_trigger = ?, updated_at = ?, updated_by = ? WHERE id = 1",
                    trigger, now, actor);
            jdbc.update("INSERT INTO counter_print_settings_history (from_trigger, to_trigger, changed_at, changed_by) "
                    + "VALUES (?, ?, ?, ?)", from, trigger, now, actor);
            sessions.forgetPrintTrigger();
        }
        return state();
    }
}
