package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.service.OcrTerminalStatusService.ConnectedTerminal;
import com.scrapmetalrecycling.service.OcrTerminalStatusService.OfflineTerminal;
import com.scrapmetalrecycling.service.OcrTerminalStatusService.SharedCode;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * 開単頁の外場の帯（D 窓 草稿 v1・大王 2026-10-20 点頭 ①〜④）。OCR の帯（{@link OcrTerminalStatusService}）の外場版。
 *
 * <ul>
 *   <li>外場の開関（{@code app.field.enabled}）が開いていて、外場の営業の班が開いていて、つながっている外場端末が 0 台なら、
 *       帯に<b>外場の今日のコード</b>を出す（OCR と同じく同じ権限の PC には同じ番号・ADMIN は登録、操作員は今日だけ）</li>
 *   <li>「今日は外場を使わない」: 班に誰が・いつ押したかを書く（V169）。押された班ではコードを出さない。
 *       班は 0 時で閉じるので、次の営業開始の班ではまた帯が出る</li>
 *   <li>押されていても、外場の平板がつながったことは答える（PC が緑の帯を出す）</li>
 * </ul>
 */
@Service
public class FieldTerminalStatusService {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    /** 「今日は外場を使わない」を押した人と時刻 */
    public record Dismissal(String by, LocalDateTime at) {}

    /**
     * @param enabled   外場の開関。false なら他は全部空（帯を出さない）
     * @param live      外場の営業の班が開いているか
     * @param dismissed この班で「今日は外場を使わない」が押されていれば、その記録
     */
    public record FieldStatus(boolean enabled, boolean live, int registered, List<ConnectedTerminal> connected,
                              List<OfflineTerminal> offline, SharedCode code, Dismissal dismissed) {}

    private record LiveShift(UUID id, Dismissal dismissed) {}

    private final JdbcTemplate jdbc;
    private final OcrTerminalStatusService statuses;
    private final boolean enabled;

    public FieldTerminalStatusService(JdbcTemplate jdbc, OcrTerminalStatusService statuses,
                                      @Value("${app.field.enabled:false}") boolean enabled) {
        this.jdbc = jdbc;
        this.statuses = statuses;
        this.enabled = enabled;
    }

    public FieldStatus status(String actor, String role) {
        if (!enabled) return new FieldStatus(false, false, 0, List.of(), List.of(), null, null);
        LiveShift shift = liveShift();
        Dismissal dismissed = shift == null ? null : shift.dismissed();
        var s = statuses.statusOf(RegisteredTerminalService.FIELD, shift != null, dismissed == null, actor, role);
        return new FieldStatus(true, s.live(), s.registered(), s.connected(), s.offline(), s.code(), dismissed);
    }

    /**
     * 「今日は外場を使わない」。いま開いている外場の営業の班に、最初に押した人と時刻を残す（2 回目は上書きしない）。
     *
     * @throws IllegalStateException 開関が閉じている・外場の営業の班が開いていない
     */
    @Transactional
    public FieldStatus dismiss(String actor, String role) {
        if (!enabled) throw new IllegalStateException("FIELD_DISABLED");
        List<UUID> open = jdbc.queryForList("SELECT id FROM counter_shifts WHERE purpose = 'FIELD' AND mode = 'LIVE' "
                + "AND closed_at IS NULL FOR UPDATE", UUID.class);
        if (open.isEmpty()) throw new IllegalStateException("NO_LIVE_FIELD_SHIFT");
        jdbc.update("UPDATE counter_shifts SET banner_dismissed_at = ?, banner_dismissed_by = ? "
                        + "WHERE id = ? AND banner_dismissed_at IS NULL",
                LocalDateTime.now(JST), who(actor), open.getFirst());
        return status(actor, role);
    }

    /** 操作員名は 100 字まで登録できるが記録の列は 64 字 —— RegisteredTerminalService の監査と同じく列の幅に切る */
    private static String who(String actor) {
        String t = actor == null ? "" : actor.trim();
        if (t.isEmpty()) return "?";
        return t.length() <= 64 ? t : t.substring(0, 64);
    }

    private LiveShift liveShift() {
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT id, banner_dismissed_at, banner_dismissed_by "
                + "FROM counter_shifts WHERE purpose = 'FIELD' AND mode = 'LIVE' AND closed_at IS NULL");
        if (rows.isEmpty()) return null;
        Map<String, Object> r = rows.getFirst();
        Object at = r.get("banner_dismissed_at");
        LocalDateTime when = at instanceof java.sql.Timestamp ts ? ts.toLocalDateTime() : (LocalDateTime) at;
        return new LiveShift((UUID) r.get("id"), when == null ? null : new Dismissal((String) r.get("banner_dismissed_by"), when));
    }
}
