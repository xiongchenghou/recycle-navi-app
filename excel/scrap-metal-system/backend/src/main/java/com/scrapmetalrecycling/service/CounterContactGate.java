package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;

/**
 * PC が受付を出すときに載せた担当者（司機）が、その会社のものかを確かめる門（Q-21・大王 2026-10-07）。
 * 他社の担当者 id を載せても iPad にその人が出ないよう、attach の段階と同じ条件（id かつ customer_id）で掛ける。
 * 単独の純粋な門にしてあるのは、DB なしで単体試験できるようにするため。
 */
final class CounterContactGate {
    private CounterContactGate() {}

    static void require(JdbcTemplate jdbc, ObjectNode display, Long customerId) {
        JsonNode contact = display.path("contact");
        if (!contact.isObject() || !contact.hasNonNull("id")) return;
        long contactId = contact.path("id").asLong(0);
        var live = customerId == null || contactId <= 0 ? java.util.List.<Long>of() : jdbc.queryForList(
                "SELECT COALESCE(merged_into_contact_id, id) FROM customer_contacts WHERE id = ? AND customer_id = ?",
                Long.class, contactId, customerId);
        if (live.size() != 1) throw new IllegalArgumentException("選んだ担当者はこのお客様のものではありません");
        // 画面を開いた後に重複が合併された（V189）: 止めずに残った方の人として出す（宁可记错，也不能挡营业）
        if (live.getFirst() != contactId && contact instanceof ObjectNode node) node.put("id", live.getFirst());
    }
}
