package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * 顧客資料の「変更履歴」（読み取り専用・大王 2026-10-10「旧値は履歴に残す」の閲覧口）。
 *
 * <p>{@code customer_events} の {@code CONTACT_INFO_CHANGE}（⑦・E 証件補全・重複客工作台が項目ごとに
 * {"field","from","to"} で書く）だけを新しい順に返す。<b>書き込みはしない</b>。証件番号は書き込み側で既に伏せ字。
 * 氏名・住所・電話を含むので、返せるのは ADMIN・OPERATOR だけ（コントローラーの権限）。</p>
 */
@Service
@RequiredArgsConstructor
public class CustomerChangeHistoryService {

    public static final int DEFAULT_LIMIT = 100;
    public static final int MAX_LIMIT = 500;
    private static final ObjectMapper JSON = new ObjectMapper();

    private final JdbcTemplate jdbc;

    /** field＝項目名（name/address/phone/birthDate/idDocumentNo…）。from＝変更前（空は ""）。source＝書いた機能 */
    public record Entry(long id, String field, String from, String to, String source, String operatorName, LocalDateTime createdAt) {}

    public List<Entry> list(Long customerId, Integer limit) {
        if (customerId == null) throw new IllegalArgumentException("客番号がありません");
        int n = limit == null ? DEFAULT_LIMIT : Math.max(1, Math.min(limit, MAX_LIMIT));
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, event_content, operator_name, created_at FROM customer_events "
                        + "WHERE customer_id = ? AND event_type = 'CONTACT_INFO_CHANGE' AND event_content LIKE '%\"field\"%' ORDER BY created_at DESC, id DESC LIMIT ?",
                customerId, n);
        List<Entry> out = new ArrayList<>();
        for (Map<String, Object> r : rows) {
            try {
                JsonNode c = JSON.readTree((String) r.get("event_content"));
                if (!c.hasNonNull("field")) continue;
                java.sql.Timestamp at = (java.sql.Timestamp) r.get("created_at");
                out.add(new Entry(((Number) r.get("id")).longValue(), c.get("field").asText(), text(c, "from"), text(c, "to"),
                        text(c, "source"), (String) r.get("operator_name"), at == null ? null : at.toLocalDateTime()));
            } catch (Exception ignore) {
                // 読めない内容（旧形式など）は出さない。履歴画面を壊さない
            }
        }
        return out;
    }

    private static String text(JsonNode node, String key) {
        return node.hasNonNull(key) ? node.get(key).asText() : "";
    }
}
