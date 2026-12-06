package com.scrapmetalrecycling.service;

import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.time.ZoneId;

/**
 * 「不再来了」で収起した司機が、また証件で来たら名簿へ戻す（2026-10-31 司機管理 V12）。
 *
 * <p>裁定 108 の「隠した老客は認められたら戻る」と同じ考え。戻したことは監査に RESTORE で残す
 * （誰が収起したか・いつかを before に写す）。収起していない行には何もしない。</p>
 */
final class ContactRestore {

    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private ContactRestore() {
    }

    static void restoreIfHidden(JdbcTemplate jdbc, long contactId, long customerId, String actorName) {
        var hidden = jdbc.queryForList("SELECT hidden_at, hidden_by_name FROM customer_contacts "
                + "WHERE id = ? AND customer_id = ? AND hidden_at IS NOT NULL FOR UPDATE", contactId, customerId);
        if (hidden.isEmpty()) return;
        LocalDateTime now = LocalDateTime.now(JST);
        jdbc.update("UPDATE customer_contacts SET hidden_at = NULL, hidden_by_name = NULL, updated_at = ? WHERE id = ?",
                now, contactId);
        jdbc.update("INSERT INTO customer_contact_audit (customer_id, contact_id, action, actor_name, before_json, after_json, created_at) "
                        + "VALUES (?, ?, 'RESTORE', ?, jsonb_build_object('hiddenAt', CAST(? AS text), 'hiddenByName', CAST(? AS text)), "
                        + "jsonb_build_object('reason', 'COUNTER_RETURNED'), ?)",
                customerId, contactId, actorName, String.valueOf(hidden.getFirst().get("hidden_at")),
                hidden.getFirst().get("hidden_by_name"), now);
    }
}
