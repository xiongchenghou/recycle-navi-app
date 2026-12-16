package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;

import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** サービス端の署名資料控え。媒体は複製せず元 intake の実バイトを摘要で確認する。 */
final class CounterSignedSource {
    static final String KEY="serverSignedSource", ADOPTION="storedFrontAdoption";
    private static final ObjectMapper JSON=new ObjectMapper();
    private CounterSignedSource() {}

    static void lockCurrentIntake(JdbcTemplate jdbc, UUID session) {
        var ids=jdbc.queryForList("SELECT intake_id FROM counter_sessions WHERE id=?", Long.class, session);
        if (!ids.isEmpty() && ids.getFirst()!=null) CounterIntakeSourceProtection.lock(jdbc, ids.getFirst());
    }

    static ObjectNode snapshot(JdbcTemplate jdbc, Map<String,Object> session, boolean lock) {
        if (!(session.get("intake_id") instanceof Number id)) return null;
        if (lock) CounterIntakeSourceProtection.lock(jdbc,id.longValue());
        var rows=jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=?",id.longValue());
        if(rows.size()!=1 || !"FRONT".equals(rows.getFirst().get("side"))
                || Boolean.TRUE.equals(rows.getFirst().get("is_test"))!=Boolean.TRUE.equals(session.get("test_mode")))
            throw unverifiable();
        var scan=rows.getFirst();var out=JSON.createObjectNode();
        for(String key:List.of("id","sha256","source","side","ocr_status","doc_no","doc_type","attached_customer_id","attached_contact_id","is_test"))
            out.set(key,JSON.valueToTree(scan.get(key)));
        out.set("ocr",object(scan.get("ocr_json")));
        out.put("expiresOn",Objects.toString(scan.get("expires_on"),null));
        out.put("imageDigest",digest((byte[])scan.get("image_bytes")));
        return object(out.toString());
    }

    static String freezeDisplay(JdbcTemplate jdbc, UUID sessionId, UUID signatureId, LocalDateTime capturedAt, String client) {
        var display=object(client);
        display.remove(List.of(KEY,ADOPTION));
        var session=jdbc.queryForMap("SELECT * FROM counter_sessions WHERE id=?",sessionId);
        // 司機直接署名（Q-21）: 司機名・会社名を含む印をサーバの記録から署名源へ凍結する（client の同名は使わない）。
        // 「柜台は Y なのに PC は X を選んだ」が後から見つかるようにするため。
        display.remove(CounterSessionService.DRIVER_DIRECT_SIGN);
        var driverStamp=CounterDriverDirect.stamp(session.get("display_json"));
        if(driverStamp!=null) display.set(CounterSessionService.DRIVER_DIRECT_SIGN,driverStamp.deepCopy());
        var source=snapshot(jdbc,session,true);
        if(source!=null) {
            source.put("schemaVersion",1).put("sessionId",sessionId.toString())
                    .put("signatureId",signatureId.toString()).put("capturedAt",capturedAt.toString());
            source.set("sessionCustomerId",JSON.valueToTree(session.get("customer_id")));
            // 確認済み表示・申告はサーバー保存分だけ。client の取引 CUSTOM を本人資料にしない。
            var server=object(session.get("display_json"));
            source.set("confirmedDocument",server.path("idDoc").deepCopy());
            var visitor=server.path(CounterSeparateVisitorService.VISITOR);
            source.set("confirmedPerson",(visitor.isObject() ? visitor.path("person") : server.path("partySelection").path("person")).deepCopy());
            source.put("partyKind",server.path("partySelection").path("kind").asText(server.path("partyKind").asText("")));
            source.set("declared",object(session.get("submitted_json")).path("declared").deepCopy());
            var adoption=CounterStoredFrontDocumentService.validatedAdoption(jdbc,session);
            if(adoption!=null) source.set(ADOPTION,adoption.deepCopy());
            display.set(KEY,source);
        }
        return client==null && display.isEmpty() ? null : display.toString();
    }

    /** 当該伝票へ結んだ実署名のみ。旧 session のサービス端 seed は明示移行互換。 */
    static JsonNode forSignature(Map<String,Object> signature) {
        if(signature==null) return null;
        var display=object(signature.get("display_json"));
        if(display.has(KEY)) {
            var source=display.path(KEY);
            if(!source.isObject() || source.path("schemaVersion").asInt()!=1
                    || !Objects.toString(signature.get("session_id"),"").equals(source.path("sessionId").asText())
                    || !Objects.toString(signature.get("id"),"").equals(source.path("signatureId").asText())) throw unverifiable();
            try {
                LocalDateTime at=signature.get("captured_at") instanceof java.sql.Timestamp ts ? ts.toLocalDateTime()
                        : (LocalDateTime)signature.get("captured_at");
                if(!at.equals(LocalDateTime.parse(source.path("capturedAt").asText()))) throw unverifiable();
            } catch(RuntimeException invalidBinding) { throw unverifiable(); }
            return source;
        }
        var legacy=object(signature.get("session_display_json")).path("transactionProfileSeed").path("signedSource");
        return legacy.isObject() ? legacy : null;
    }

    /**
     * 紙に載せる署名時の写しと、紙に書き添える注記。
     *
     * @param image      署名時と同じ物と摘要で確かめた写し。確かめられなければ null（現在の画像で代用しない）
     * @param imageNote  写しを載せられない理由（載せたときは null）
     * @param recordNote 署名時の記録と今の台帳の食い違い（無ければ null）
     * @param reassigned 署名後に別の顧客へ付け替えた。相手方の欄は台帳（今の顧客）でなく署名時の資料から取ること
     */
    record Evidence(byte[] image, String imageNote, String recordNote, boolean reassigned) {}

    /**
     * 署名時の写しを確かめる。署名後に顧客を<b>統合</b>しただけなら同じ人なので、そのまま出す
     * （大王 2026-12-16: 確認書が開けない伝票が多数）。<b>別の顧客へ付け替えた</b>伝票は署名した人の資料だけで出し、
     * 付け替えを書き添える（大王 2026-12-16 問答卡「按签名的人出纸」）—— 今の顧客の値を混ぜると 1 枚に二人の情報が載る。
     */
    static Evidence evidence(JdbcTemplate jdbc, JsonNode source, Long ledgerIntake, Object ledgerCustomer) {
        long id=source.path("id").asLong(-1);
        if(id<1) throw unverifiable();
        boolean reassigned=source.hasNonNull("sessionCustomerId") && ledgerCustomer instanceof Number customer
                && !sameCustomer(jdbc,source.path("sessionCustomerId").asLong(-1),customer.longValue());
        String recordNote=reassigned ? "署名後に伝票のお客様が変更されています。この記録は署名した方の資料です" : null;
        if(!reassigned && ledgerIntake!=null && ledgerIntake!=id) recordNote="署名時の写しを載せています（台帳の写しと番号が違います）";
        byte[] bytes=jdbc.queryForList("SELECT image_bytes FROM customer_id_document_intake WHERE id=?",id).stream()
                .map(row->(byte[])row.get("image_bytes")).findFirst().orElse(null);
        if(bytes==null || bytes.length==0) return new Evidence(null,"署名時の証明書画像が残っていません",recordNote,reassigned);
        if(!digest(bytes).equals(source.path("imageDigest").asText()))
            return new Evidence(null,"署名後に画像が変わったため載せていません",recordNote,reassigned);
        return new Evidence(bytes,null,recordNote,reassigned);
    }

    /** 同じ顧客か。署名後に統合された先も同じとみなす（統合は台帳の customer_id だけを付け替える・続けて統合されていれば辿る） */
    private static boolean sameCustomer(JdbcTemplate jdbc, long signed, long current) {
        return signed==current || Boolean.TRUE.equals(jdbc.queryForObject("""
                WITH RECURSIVE moved(id) AS (
                    SELECT ?::bigint
                    UNION SELECT m.target_customer_id FROM customer_merges m JOIN moved ON m.source_customer_id=moved.id)
                SELECT EXISTS(SELECT 1 FROM moved WHERE id=?)""",Boolean.class,signed,current));
    }

    static ObjectNode object(Object raw) {
        try {var node=JSON.readTree(Objects.toString(raw,"{}")); if(node instanceof ObjectNode o) return o;}
        catch(Exception ignored) { /* 旧資料の無い値を推測で埋めない。 */ }
        return JSON.createObjectNode();
    }
    static String digest(byte[] bytes) {
        if(bytes==null || bytes.length==0) throw unverifiable();
        try {return HexFormat.of().formatHex(java.security.MessageDigest.getInstance("SHA-256").digest(bytes));}
        catch(java.security.NoSuchAlgorithmException impossible) {throw new IllegalStateException(impossible);}
    }
    static CustomerIdDocumentService.IdDocumentException unverifiable() {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"SIGNED_SOURCE_UNVERIFIABLE",
                "署名した証明書資料を確認できません。元の資料を確認してください（現在の画像では代用しません）");
    }
}
