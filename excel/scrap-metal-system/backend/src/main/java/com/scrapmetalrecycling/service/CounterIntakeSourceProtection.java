package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Objects;
import java.util.function.IntSupplier;

/** 署名の読取りと遅着 OCR/向き修正は同じ intake 行で直列化する。 */
final class CounterIntakeSourceProtection {
    private static final ObjectMapper JSON = new ObjectMapper();
    private CounterIntakeSourceProtection() {}

    /** 呼び手が受付の錠を持つ時にも、顧客/受付の錠を逆順で取りに行かない。 */
    static void lock(JdbcTemplate jdbc, long id) {
        jdbc.queryForList("SELECT id FROM customer_id_document_intake WHERE id=? FOR UPDATE", id);
    }

    static boolean referenced(JdbcTemplate jdbc, long id) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM slip_legal_ledger WHERE id_front_intake_id=?)", Boolean.class, id))) return true;
        // JSON の空白/改行には依存せず、候補絞込み後に実際の source ID を読む。
        // 旧 text JSON を SQL cast すると壊れた旧行が全体を止めるため、cast しない。
        String candidate = "%\"id\"%" + id + "%";
        var rows = jdbc.queryForList("SELECT s.intake_id,g.display_json AS signature_display,s.display_json AS session_display "
                + "FROM counter_signatures g FULL JOIN counter_sessions s ON s.id=g.session_id "
                + "WHERE (s.intake_id=? OR g.display_json LIKE ? OR s.display_json LIKE ?) "
                + "AND (g.id IS NOT NULL OR s.signed_at IS NOT NULL OR s.slip_id IS NOT NULL "
                + "OR EXISTS(SELECT 1 FROM counter_session_slips l WHERE l.session_id=s.id))", id, candidate, candidate);
        for (var row : rows) {
            if (row.get("intake_id") instanceof Number n && n.longValue()==id) return true;
            if (sourceId(row.get("signature_display"), "serverSignedSource")==id
                    || sourceId(row.get("session_display"), "transactionProfileSeed", "signedSource")==id) return true;
        }
        return false;
    }

    static void requireMutable(JdbcTemplate jdbc, long id) {
        lock(jdbc, id);
        if (referenced(jdbc, id)) throw new CustomerIdDocumentService.IdDocumentException(
                HttpStatus.CONFLICT, "SIGNED_SOURCE_LOCKED", "署名・伝票に記録した証明書は書き換えできません。新しく取り込んでください");
    }

    /** executor 自己呼出しにも効く実取引。OCR の通信中は行錠を持たない。 */
    static int writeIfMutable(JdbcTemplate jdbc, long id, IntSupplier write) {
        var tx = new TransactionTemplate(new DataSourceTransactionManager(Objects.requireNonNull(jdbc.getDataSource())));
        Integer count = tx.execute(status -> {
            lock(jdbc, id);
            // 行錠取得後の新しい statement snapshot で、待ち中に commit した署名を確認する。
            if (referenced(jdbc, id)) return 0;
            return write.getAsInt();
        });
        return count == null ? 0 : count;
    }

    private static long sourceId(Object raw, String... path) {
        try {
            JsonNode node=JSON.readTree(Objects.toString(raw, "{}"));
            for (String key:path) node=node.path(key);
            return node.path("id").asLong(-1);
        } catch (Exception invalidLegacyJson) { return -1; }
    }
}
