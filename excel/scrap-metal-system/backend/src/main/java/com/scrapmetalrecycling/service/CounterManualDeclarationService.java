package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/** 証件を作らず、PC が明示した同じ個人の署名済み申告だけを本次確認へ渡す。 */
@Service
@RequiredArgsConstructor
public class CounterManualDeclarationService {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;
    public record Profile(UUID sourceSessionId, JsonNode declared) {}

    /** 操作員が PC で転記する申告（個人のみ）。registrationKind は null なら INDIVIDUAL。 */
    public record OperatorDeclaration(String name, String address, String phone, String age, String registrationKind) {}

    /** 本次の転記の印（display_json）の鍵。server だけが書く。PC の明細送信・新規受付ではこの鍵を捨てる */
    public static final String TRANSCRIPTION = "operatorTranscription";
    /** iPad が見ていた転記の版。確認・署名・自動保存が古い画面から来たら受け付けない */
    private static final String TRANSCRIPTION_VERSION_FIELD = "operatorTranscriptionVersion";
    private static final java.util.regex.Pattern PHONE_CHARS = java.util.regex.Pattern.compile("[0-9+()\\- 　－ー]+");

    /**
     * 「我们代为输入」: 身分証を出せない客の申告を、操作員が PC で転記して iPad へ渡す。
     *
     * <p>🔴 <b>来源を偽らない</b>: 証件の提示でも客の手書きでもないので、申告の来源は
     * {@code OPERATOR_TRANSCRIBED}（操作員・時刻・版）と刻む。預かり・本人照合・署名・同意・本次車号には触れない。
     * 客が iPad で確認・直し・署名する（署名後は置き換えられない）。</p>
     */
    @Transactional
    public void transcribe(UUID sessionId, OperatorDeclaration form, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new ForbiddenOperationException("受付の操作権限を確認してください");
        var declared = validate(form);
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        var row = rows.getFirst();
        Number owner = (Number) row.get("operator_id");
        if (!actor.isAdmin() && (owner == null || actor.operatorId().longValue() != owner.longValue()))
            throw new ForbiddenOperationException("他の操作員の受付です");
        var display = object(row.get("display_json"));
        if (CounterSessionService.attachedIntakeReading(jdbc, row.get("intake_id")))
            throw new IllegalStateException(CounterSessionService.INTAKE_STILL_READING);
        if (!"OPERATOR_INPUT".equals(display.path("idExitRoute").asText())
                || !List.of("PENDING", "IN_PROGRESS").contains(row.get("status"))
                || !timestamp(row.get("expires_at")).isAfter(now()) || CounterSessionService.attachedIntakeHolds(jdbc, row.get("intake_id"))
                || row.get("signed_at") != null || row.get("collected_at") != null || row.get("slip_id") != null
                || "SALE".equals(display.path("mode").asText()) || "SALE".equals(display.path("slipType").asText())
                || CounterQuickVisitService.QUICK.equals(row.get("reception_mode")))
            throw new IllegalStateException("この受付では操作員の代理入力を受けられません");
        if (jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?", Integer.class, sessionId) > 0)
            throw new IllegalStateException("署名後の申告は置き換えられません");
        if (row.get("customer_id") != null) {
            var customer = jdbc.queryForList("SELECT name,customer_kind,invoice_registration,merged_into_customer_id FROM customers WHERE id=?", row.get("customer_id"));
            if (customer.isEmpty() || customer.getFirst().get("merged_into_customer_id") != null
                    || CustomerCategoryResolver.isCorporate((String) customer.getFirst().get("customer_kind"),
                    (String) customer.getFirst().get("name"), (String) customer.getFirst().get("invoice_registration")))
                throw new IllegalStateException("この受付のお客様は個人として代理入力できません");
        }
        // 読めなかった預かりは代理入力を塞がない（2026-10-17「証明書がない」）。読めた・読み取り中の証件は上で断っている。
        // 外すのは断りを全部通した後 —— 断るときに何も変えない
        CounterSessionService.detachUnreadIntake(jdbc, sessionId);
        var at = now().toString();
        var version = UUID.randomUUID().toString();
        var marker = JSON.createObjectNode().put("version", version).put("operatorId", actor.operatorId())
                .put("operatorName", actor.name()).put("at", at);
        display.set(TRANSCRIPTION, marker);
        var source = JSON.createObjectNode().put("kind", "OPERATOR_TRANSCRIBED").put("operatorId", actor.operatorId())
                .put("operatorName", actor.name()).put("at", at).put("version", version);
        ObjectNode submitted = JSON.createObjectNode();
        submitted.set("declared", declared);
        submitted.set("declarationSource", source);
        jdbc.update("UPDATE counter_sessions SET display_json=?,submitted_json=?,updated_at=? WHERE id=?",
                display.toString(), submitted.toString(), now(), sessionId);
        sessions.wakeWaitersAfterCommit();
    }

    private static ObjectNode validate(OperatorDeclaration form) {
        if (form == null) throw new IllegalArgumentException("申告の内容を入力してください");
        String name = clean(form.name()), address = clean(form.address()), phone = clean(form.phone());
        if (name == null || name.length() > 100) throw new IllegalArgumentException("氏名は 1〜100 字で入力してください");
        if (address == null || address.length() > 300) throw new IllegalArgumentException("住所は 1〜300 字で入力してください");
        if (phone == null || phone.length() > 30 || !PHONE_CHARS.matcher(phone).matches()
                || phone.replaceAll("[^0-9]", "").length() < 9 || phone.replaceAll("[^0-9]", "").length() > 15)
            throw new IllegalArgumentException("電話番号を確認してください");
        String ageText = clean(form.age());
        if (ageText == null || !ageText.matches("[0-9]{1,3}") || Integer.parseInt(ageText) < 1 || Integer.parseInt(ageText) > 120)
            throw new IllegalArgumentException("年齢は 1〜120 で入力してください");
        String kind = clean(form.registrationKind());
        if (kind == null) kind = "INDIVIDUAL";
        if (!List.of("INDIVIDUAL", "SOLE_PROPRIETOR").contains(kind))
            throw new IllegalArgumentException("代理入力できるのは個人・個人事業主のお客様だけです");
        return JSON.createObjectNode().put("name", name).put("address", address).put("phone", phone)
                .put("age", String.valueOf(Integer.parseInt(ageText))).put("registrationKind", kind);
    }
    private static String clean(String value) {
        if (value == null) return null;
        String trimmed = value.strip();
        return trimmed.isEmpty() ? null : trimmed;
    }

    @Transactional(readOnly=true)
    public Optional<Profile> history(UUID sessionId, Long customerId, CurrentActor actor) {
        requireSession(sessionId,customerId,actor,false);
        return previous(sessionId,customerId);
    }

    @Transactional
    public void reuse(UUID sessionId, Long customerId, UUID sourceSessionId, CurrentActor actor) {
        CounterSessionService.lockCustomerRows(jdbc,customerId);
        var current=requireSession(sessionId,customerId,actor,true);
        var display=object(current.get("display_json"));
        if (sourceSessionId != null && sourceSessionId.toString().equals(display.path("manualSourceSessionId").asText()))
            return; // 同一要求の再送で本次編集や署名を消さない。
        var profile=previous(sessionId,customerId).filter(p->p.sourceSessionId().equals(sourceSessionId))
                .orElseThrow(()->new ResourceNotFoundException("再利用できる前回の手入力がありません"));
        ObjectNode declared=JSON.createObjectNode();
        for (String field:List.of("name","address","phone","age","registrationKind"))
            if (profile.declared().hasNonNull(field)) declared.set(field,profile.declared().get(field).deepCopy());
        declared.set("editedByCustomer",JSON.createObjectNode().put("name",true).put("address",true));
        ObjectNode submitted=JSON.createObjectNode().set("declared",declared);
        display.put("idExitRoute","CUSTOMER_INPUT");
        display.put("manualSourceSessionId",profile.sourceSessionId().toString());
        submitted.set("declarationSource",JSON.createObjectNode().put("kind","MANUAL_REUSED")
                .put("sessionId",profile.sourceSessionId().toString()));
        jdbc.update("UPDATE counter_sessions SET display_json=?,submitted_json=?,updated_at=? WHERE id=?",
                display.toString(),submitted.toString(),now(),sessionId);
        sessions.wakeWaitersAfterCommit();
        // intake・本人照合・確認時刻・署名・本次車号には触れない。
    }

    private Map<String,Object> requireSession(UUID id,Long customerId,CurrentActor actor,boolean lock) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new ForbiddenOperationException("受付の操作権限を確認してください");
        var rows=jdbc.queryForList("SELECT s.*,c.name AS customer_name,c.customer_kind,c.invoice_registration,c.is_test AS customer_test,c.merged_into_customer_id "
                +"FROM counter_sessions s JOIN customers c ON c.id=s.customer_id WHERE s.id=? "
                +(lock?"FOR UPDATE OF s":""),id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("お客様をPCで選択してください");
        var row=rows.getFirst();
        if (!actor.isAdmin() && !actor.operatorId().equals(((Number)row.get("operator_id")).longValue()))
            throw new ForbiddenOperationException("他の操作員の受付です");
        if (customerId == null || !customerId.equals(((Number)row.get("customer_id")).longValue()))
            throw new IllegalStateException("お客様が変更されています。受付を確認してください");
        var display=object(row.get("display_json"));
        if (CounterSessionService.attachedIntakeReading(jdbc, row.get("intake_id")))
            throw new IllegalStateException(CounterSessionService.INTAKE_STILL_READING);
        if (!List.of("PENDING","IN_PROGRESS").contains(row.get("status"))
                || !timestamp(row.get("expires_at")).isAfter(now()) || CounterSessionService.attachedIntakeHolds(jdbc, row.get("intake_id"))
                || Boolean.TRUE.equals(row.get("test_mode"))
                || row.get("signed_at") != null || row.get("collected_at") != null || row.get("slip_id") != null
                || "SALE".equals(display.path("mode").asText()) || "SALE".equals(display.path("slipType").asText())
                || CounterQuickVisitService.QUICK.equals(row.get("reception_mode"))
                || row.get("merged_into_customer_id") != null || Boolean.TRUE.equals(row.get("customer_test"))
                || CustomerCategoryResolver.isCorporate((String)row.get("customer_kind"),(String)row.get("customer_name"),(String)row.get("invoice_registration")))
            throw new IllegalStateException("この受付では前回の個人申告を再利用できません");
        if (jdbc.queryForObject("SELECT count(*) FROM counter_signatures WHERE session_id=?",Integer.class,id)>0)
            throw new IllegalStateException("署名後の申告は置き換えられません");
        // 読めなかった預かりは前回の申告の再利用を塞がない（2026-10-17）。外すのは断りを全部通した後
        if (lock) CounterSessionService.detachUnreadIntake(jdbc, id);
        return row;
    }

    private Optional<Profile> previous(UUID current,long customerId) {
        var rows=jdbc.queryForList("SELECT h.id,h.submitted_json FROM counter_sessions h "
                +"JOIN customers c ON c.id=h.customer_id WHERE h.customer_id=? AND h.id<>? "
                +"AND h.intake_id IS NULL AND h.status<>'CANCELLED' AND NOT h.test_mode AND NOT c.is_test "
                +"AND h.signed_at IS NOT NULL AND h.collected_at IS NOT NULL AND h.consent_agreed_at IS NOT NULL "
                +"AND EXISTS (SELECT 1 FROM counter_signatures sig WHERE sig.session_id=h.id) "
                +"AND EXISTS (SELECT 1 FROM slips s WHERE s.id=h.slip_id AND s.customer_id=h.customer_id "
                +"AND s.slip_type='PURCHASE' AND s.status<>'VOID' AND NOT s.is_test) "
                +"ORDER BY h.collected_at DESC,h.id DESC",customerId,current);
        for (var row:rows) {
            try {
                var root=object(row.get("submitted_json"));var declared=root.path("declared");
                if (root.hasNonNull("idDocument") || "CORPORATE".equals(declared.path("party").asText())) continue;
                if (!nonblank(declared,"name") || !nonblank(declared,"address") || !nonblank(declared,"phone")) continue;
                return Optional.of(new Profile((UUID)row.get("id"),declared));
            } catch (IllegalArgumentException ignored) { /* 壊れた履歴を推測で補わない。 */ }
        }
        return Optional.empty();
    }

    /** PCが指定した手入力経路。証件の預かりが在る便は手入力扱いへ緩めない。 */
    static boolean isManualRoute(Object intakeId,Object displayJson) {
        var display=object(displayJson);
        return intakeId==null && (List.of("CUSTOMER_INPUT","OPERATOR_INPUT").contains(display.path("idExitRoute").asText())
            // B2: 銅なし 1 万円未満で証件を読まない便も「証件の本人確認ではない」側（確認時刻を刻まない・照合待ちを作らない）
            || com.scrapmetalrecycling.util.CounterIdentityCheck.withoutDocument(null,display));
    }
    static boolean isManualSession(JdbcTemplate jdbc,UUID sessionId) {
        var rows=jdbc.queryForList("SELECT intake_id,display_json FROM counter_sessions WHERE id=?",sessionId);
        return !rows.isEmpty() && isManualRoute(rows.getFirst().get("intake_id"),rows.getFirst().get("display_json"));
    }

    /** 手入力の確認を、証件の核验に見せない。來源はPCの服務端記録からだけ作る。 */
    static String stamp(JdbcTemplate jdbc,UUID sessionId,String incoming) {
        if (incoming == null || incoming.isBlank()) return incoming;
        var rows=jdbc.queryForList("SELECT intake_id,display_json,submitted_json FROM counter_sessions WHERE id=?",sessionId);
        if (rows.isEmpty() || !isManualRoute(rows.getFirst().get("intake_id"),rows.getFirst().get("display_json"))) return incoming;
        var display=object(rows.getFirst().get("display_json"));
        var root=object(incoming);
        // PC の再利用より前に出た停筆保存は、新しい来源の申告を上書きしてはならない。
        if (display.hasNonNull("manualSourceSessionId")
                && !display.path("manualSourceSessionId").asText().equals(root.path("manualSourceSessionId").asText()))
            throw new ManualSourceChangedException();
        var saved=object(rows.getFirst().get("submitted_json")).path("declared");
        var declared=root.path("declared");
        if (saved.isObject() && !saved.isEmpty() && (!declared.isObject() || declared.isEmpty()))
            throw new IllegalStateException("申告資料を読み直してから確認してください");
        // 操作員が転記した申告: iPad が見ていた版が今の版と違えば受け付けない（転記の前に出た停筆保存で上書きしない）
        var transcription=display.path(TRANSCRIPTION);
        if (transcription.isObject()
                && !transcription.path("version").asText().equals(root.path(TRANSCRIPTION_VERSION_FIELD).asText("")))
            throw new ManualSourceChangedException();
        root.remove(List.of("idDocument","identityConfirmed","manualSourceSessionId",TRANSCRIPTION_VERSION_FIELD));
        // B2 の便は申告（第④種）でもない —— 氏名と署名だけ。来歴の名前を分けて、PC と台帳が「申告＋署名」と名乗らないようにする
        boolean nameSign=!List.of("CUSTOMER_INPUT","OPERATOR_INPUT").contains(display.path("idExitRoute").asText());
        ObjectNode source=JSON.createObjectNode().put("kind",nameSign?"NAME_SIGN"
                :display.hasNonNull("manualSourceSessionId")?"MANUAL_REUSED":"MANUAL");
        if (display.hasNonNull("manualSourceSessionId")) source.set("sessionId",display.get("manualSourceSessionId"));
        if (transcription.isObject()) {
            // 来源は server の記録からだけ作る。客の端末が送った declarationSource は使わない
            source=JSON.createObjectNode().put("kind","OPERATOR_TRANSCRIBED");
            for (String field:List.of("operatorId","operatorName","at","version"))
                if (transcription.has(field)) source.set(field,transcription.get(field));
        }
        root.set("declarationSource",source);return root.toString();
    }
    /** 呼び出し側が受付行をロックした同じ取引で、客が見た來源と現状を照合する。 */
    static void requireSignatureSource(JdbcTemplate jdbc, UUID sessionId, String clientDisplay) {
        var rows=jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=?",sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        var current=object(rows.getFirst().get("display_json"));
        String expected=current.path("manualSourceSessionId").asText("");
        String seen=object(clientDisplay).path("manualSourceSessionId").asText("");
        if (!expected.equals(seen)) throw new ManualSourceChangedException();
        // 転記の版も同じ: 転記より前の画面を見て署名した客の同意を、新しい申告へ使わない
        String expectedTranscription=current.path(TRANSCRIPTION).path("version").asText("");
        String seenTranscription=object(clientDisplay).path(TRANSCRIPTION).path("version").asText("");
        if (!expectedTranscription.equals(seenTranscription)) throw new ManualSourceChangedException();
    }

    public static class ManualSourceChangedException extends IllegalStateException {
        public static final String CODE="COUNTER_MANUAL_SOURCE_CHANGED";
        public ManualSourceChangedException() {
            super("受付の申告資料が更新されています。読み直して、確認・署名してください");
        }
    }

    private static boolean nonblank(JsonNode node,String field) { return node.path(field).isTextual() && !node.path(field).asText().isBlank(); }
    private static ObjectNode object(Object raw) {
        try { var node=raw == null ? JSON.createObjectNode() : JSON.readTree(raw.toString());
            if (node instanceof ObjectNode object) return object; }
        catch (Exception error) { throw new IllegalArgumentException("申告を読み取れません",error); }
        throw new IllegalArgumentException("申告の形式を確認してください");
    }
    private static LocalDateTime timestamp(Object value) {
        return value instanceof java.sql.Timestamp time ? time.toLocalDateTime() : (LocalDateTime)value;
    }
    private static LocalDateTime now() { return LocalDateTime.now(ZoneId.of("Asia/Tokyo")); }
}
