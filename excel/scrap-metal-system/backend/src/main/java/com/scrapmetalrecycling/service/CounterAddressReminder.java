package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.UUID;

/**
 * OCR 平板 v3.2 T2b②: 次の来店で住所を強く頼むか（草稿 v3.2「确认页·下次来」・大王 10-10「住所はとばせるが着重提醒」）。
 *
 * <p>読むだけ。主档・申告・控えへは何も書かない。平板へは<b>真偽 2 つだけ</b>を渡し、住所そのものは出さない
 * （住所を出してよいのは証件で一意に認めた客だけ —— 09-26 22:2x の裁定はそのまま）。</p>
 *
 * <ul>
 *   <li>{@code onFile}: 主档に住所がある。平板の行は「お店に登録があります（画面には表示しません）」で、頼まない</li>
 *   <li>{@code skippedLastTime}: この客（統合で吸収した客を含む）の<b>最新の</b>申告が住所をとばし、
 *       しかも主档・証件の控えのどこにも住所が無い。条件は「前回」と言わない中立の文言で頼む
 *       （証件なしは PC の手選びで認人するので、来たのが家族や運転手のこともある・10-03）</li>
 * </ul>
 */
public final class CounterAddressReminder {
    public record State(boolean onFile, boolean skippedLastTime) {}
    private static final ObjectMapper JSON = new ObjectMapper();
    private CounterAddressReminder() {}

    public static State of(JdbcTemplate jdbc, long customerId, UUID excludingSession) {
        var master = jdbc.queryForList("SELECT address FROM customers WHERE id=?", String.class, customerId);
        if (master.isEmpty()) return new State(false, false);
        if (master.getFirst() != null && !master.getFirst().isBlank()) return new State(true, false);
        // 統合は counter_sessions.customer_id を吸収先へ付け替える（CustomerMergeMapper）が、吸収元の id も念のため含める
        String ids = "SELECT ? UNION SELECT id FROM customers WHERE merged_into_customer_id = ?";
        Integer documents = jdbc.queryForObject("SELECT count(*) FROM customer_id_documents WHERE customer_id IN (" + ids + ") "
                + "AND id_address IS NOT NULL AND btrim(id_address) <> ''", Integer.class, customerId, customerId);
        if (documents != null && documents > 0) return new State(false, false);
        var latest = jdbc.queryForList("SELECT submitted_json FROM counter_sessions WHERE customer_id IN (" + ids + ") "
                + "AND status = 'COMPLETED' AND collected_at IS NOT NULL AND NOT test_mode AND submitted_json IS NOT NULL "
                + "AND (CAST(? AS uuid) IS NULL OR id <> CAST(? AS uuid)) ORDER BY collected_at DESC, id DESC LIMIT 1",
                String.class, customerId, customerId, excludingSession, excludingSession);
        if (latest.isEmpty()) return new State(false, false);
        try {
            JsonNode declared = JSON.readTree(latest.getFirst()).path("declared");
            boolean skipped = declared.path("skipped").path("address").isTextual()
                    && declared.path("address").asText("").isBlank();
            return new State(false, skipped);
        } catch (Exception broken) {
            // 壊れた古い申告で今日の受付を止めない
            return new State(false, false);
        }
    }
}
