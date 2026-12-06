package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;
import java.util.UUID;

/**
 * 外場の来場 ↔ その標签から作った 1 枚目の伝票（V182〔仮番〕・裁定 145〔仮番〕）。
 * 交易履歴で伝票を作廃したら、まだ開いている来場も終わらせるための手がかり（{@link FieldLaunchService#endFromVoidedSlip}）。
 */
public final class FieldSlipLinks {
    private FieldSlipLinks() {}

    /**
     * 伝票の保存と同じ取引で 1 行残す。続き伝票（continuationOf が在る）は書かない —— 続きの自動作廃で来場を終わらせない。
     * 🔴 保存を止めない: 形の合わない id・無い来場・既に結ばれた来場は黙って書かない（SQL が例外を投げない形にしてある
     * ＝ PostgreSQL で取引を abort させない）。
     */
    public static void linkFirstSlip(JdbcTemplate jdbc, String fieldWorkId, Long continuationOf, long slipId) {
        if (jdbc == null || continuationOf != null || fieldWorkId == null || fieldWorkId.isBlank()) return;
        UUID work;
        try {
            work = UUID.fromString(fieldWorkId.trim());
        } catch (IllegalArgumentException e) {
            return;
        }
        jdbc.update("INSERT INTO shared_work_slip_links(slip_id,work_id,created_at_ms) SELECT ?,?,? "
                + "WHERE EXISTS(SELECT 1 FROM shared_works WHERE id=?) ON CONFLICT DO NOTHING",
                slipId, work, System.currentTimeMillis(), work);
    }

    /** この来場に作廃されていない伝票が結ばれていれば true（PC の「この来場を終わらせる」を断る） */
    static boolean hasLiveSlip(JdbcTemplate jdbc, UUID work) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM shared_work_slip_links l JOIN slips s ON s.id=l.slip_id "
                + "WHERE l.work_id=? AND s.status<>'VOID')", Boolean.class, work));
    }
}
