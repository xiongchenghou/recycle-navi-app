package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Map;
import java.util.UUID;

/**
 * 司機直接署名（Q-21・大王 2026-10-07「証件を一回ずつ読まなくてよい・確認済みとして扱う」）の読み書きを 1 か所に集める。
 *
 * <p>印（{@link CounterSessionService#DRIVER_DIRECT_SIGN}）はサーバだけが書く。ここは
 * ① 受付が「いまもその印どおりか」の確認（陈旧画面は 409）、② 署名へ進むときにサーバが作る申告の来歴
 * {@code REUSED_FRONT_DIRECT}、を持つ。台帳は「旧写し再利用・署名のみ」と読む（申告・本日提示と名乗らない）。</p>
 */
final class CounterDriverDirect {
    static final String SOURCE_KIND = "REUSED_FRONT_DIRECT";
    private static final ObjectMapper JSON = new ObjectMapper();
    private CounterDriverDirect() {}

    static JsonNode stamp(Object displayJson) {
        try {
            JsonNode display = displayJson instanceof JsonNode n ? n : JSON.readTree(String.valueOf(displayJson == null ? "{}" : displayJson));
            JsonNode stamp = display.path(CounterSessionService.DRIVER_DIRECT_SIGN);
            return stamp.isObject() ? stamp : null;
        } catch (Exception ex) { return null; }
    }

    /** 受付が印どおりか。印があるのに預かり・司機・顧客が変わっていたら古い画面なので止める（409）。印が無ければ何もしない。 */
    static boolean requireCurrent(JdbcTemplate jdbc, UUID sessionId) {
        var rows = jdbc.queryForList("SELECT customer_id, intake_id, display_json FROM counter_sessions WHERE id = ?", sessionId);
        if (rows.isEmpty()) return false;
        Map<String, Object> row = rows.getFirst();
        JsonNode stamp = stamp(row.get("display_json"));
        if (stamp == null) return false;
        long contactId = display(row).path("contact").path("id").asLong(0);
        Long customerId = row.get("customer_id") instanceof Number n ? n.longValue() : null;
        Long intakeId = row.get("intake_id") instanceof Number n ? n.longValue() : null;
        Integer own = customerId == null || contactId <= 0 ? 0 : jdbc.queryForObject(
                "SELECT COUNT(*) FROM customer_contacts WHERE id = ? AND customer_id = ?", Integer.class, contactId, customerId);
        if (customerId == null || intakeId == null || own == null || own != 1
                || stamp.path("customerId").asLong(-1) != customerId || stamp.path("contactId").asLong(-1) != contactId
                || stamp.path("newIntakeId").asLong(-1) != intakeId)
            throw new IllegalStateException("司機の旧写しが更新されました。画面を読み直してください");
        return true;
    }

    /** 署名へ進むときにサーバが作る申告。氏名・住所は司機档案から<b>既往</b>として持つだけで、本日の申告とは名乗らない。 */
    static String declaredJson(JsonNode stamp) {
        ObjectNode root = JSON.createObjectNode();
        ObjectNode declared = root.putObject("declared");
        declared.putObject("contact").put("id", stamp.path("contactId").asLong()).put("name", stamp.path("driverName").asText(""));
        root.putObject("declarationSource").put("kind", SOURCE_KIND)
                .put("driverName", stamp.path("driverName").asText(""))
                .put("companyName", stamp.path("companyName").asText(""))
                .put("contactId", stamp.path("contactId").asLong())
                .put("driverVersion", stamp.path("driverVersion").asText(""))
                .put("adoptedAt", stamp.path("adoptedAt").asText(""));
        return root.toString();
    }

    private static JsonNode display(Map<String, Object> row) {
        try { return JSON.readTree(String.valueOf(row.get("display_json"))); } catch (Exception ex) { return JSON.createObjectNode(); }
    }
}
