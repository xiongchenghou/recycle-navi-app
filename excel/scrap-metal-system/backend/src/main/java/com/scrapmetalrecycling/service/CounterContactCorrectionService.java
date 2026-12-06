package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.dto.CustomerContactInfoUpdateRequest;
import com.scrapmetalrecycling.dto.CustomerDTO;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

/**
 * 受付の「客户资料」弹窗（大王 2026-10-08 晩・⑦）: 操作員が<b>押した保存</b>で、客の氏名・住所・電話を
 * ① 顧客主档（{@link CustomerService#updateContactInfo}）と ② この受付の<b>訂正層</b>（{@code display_json.operatorCorrection}）へ書く。
 *
 * <h2>🔴 客が署名した申告は書き換えない</h2>
 * <p>{@code counter_sessions.submitted_json}（客が確認して署名した内容）には<b>触れない</b>。法定台帳もそれを読む。
 * 訂正は別の層（誰が・いつ・どの項目）に置き、iPad の画面と本単の表示・主档への自動転記だけが「訂正層優先」で読む
 * （{@link #effective}）。署名後でも訂正でき、署名の根拠は変わらない。</p>
 *
 * <p>個人の受付だけ（法人は客户管理から）。テストの回は主档を書かない。同期は iPad が display_json を読む既存の道を使う。</p>
 */
@Service
@RequiredArgsConstructor
public class CounterContactCorrectionService {
    /** display_json の鍵。server だけが書く（PC の明細送信・新規受付ではこの鍵を捨てて今の値を残す） */
    public static final String KEY = "operatorCorrection";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final List<String> FIELDS = List.of("name", "address", "phone");

    private final JdbcTemplate jdbc;
    private final CustomerService customers;

    public record Request(String expectedName, String expectedAddress, String expectedPhone,
                          String name, String address, String phone) {}
    public record Result(CustomerDTO customer, JsonNode correction) {}
    /** 弹窗の初期表示。declared = 客の申告（訂正層は重ねない）、correction = 訂正層、master = 今の主档 */
    public record View(Long customerId, JsonNode declared, JsonNode correction, CustomerDTO master) {}

    @Transactional(readOnly = true)
    public View view(UUID sessionId, CurrentActor actor) {
        var row = lockedOrRead(sessionId, actor, false);
        Long customerId = row.get("customer_id") instanceof Number n ? n.longValue() : null;
        JsonNode declared = object(row.get("submitted_json")).path("declared");
        JsonNode correction = object(row.get("display_json")).path(KEY);
        return new View(customerId, declared, correction.isMissingNode() ? JSON.nullNode() : correction,
                customerId == null ? null : customers.getById(customerId));
    }

    @Transactional
    public Result apply(UUID sessionId, Request req, CurrentActor actor) {
        return apply(sessionId, req, actor, CustomerService.SOURCE_COUNTER_CONTACT);
    }

    /** @param source 変更履歴の来源（開単の「✎ 修正」は {@link CustomerService#SOURCE_SLIP_CORRECTION}） */
    @Transactional
    public Result apply(UUID sessionId, Request req, CurrentActor actor, String source) {
        if (req == null) throw new IllegalArgumentException("更新内容がありません");
        /* 錠の順は他の道（顧客の更新 → 受付）と同じ: 受付はここでは読むだけ。顧客を書いた後で受付の行を錠して訂正層を書く */
        var row = lockedOrRead(sessionId, actor, false);
        if (Boolean.TRUE.equals(row.get("test_mode")))
            throw new IllegalStateException("テストの受付では客户档案を更新できません");
        String status = String.valueOf(row.get("status"));
        if (List.of("CANCELLED", "EXPIRED").contains(status))
            throw new IllegalStateException("終了した受付の資料は更新できません");
        Long customerId = row.get("customer_id") instanceof Number n ? n.longValue() : null;
        if (customerId == null) throw new IllegalStateException("先にお客様を確定してください");

        var update = new CustomerContactInfoUpdateRequest();
        update.setExpectedName(req.expectedName());
        update.setExpectedAddress(req.expectedAddress());
        update.setExpectedPhone(req.expectedPhone());
        update.setName(req.name());
        update.setAddress(req.address());
        update.setPhone(req.phone());
        update.setCounterSessionId(sessionId);
        var before = customers.getById(customerId);
        CustomerDTO after = customers.updateContactInfo(customerId, update, actor.name(), false, source);

        List<String> changed = new java.util.ArrayList<>();
        if (!java.util.Objects.equals(nz(before.getName()), nz(after.getName()))) changed.add("name");
        if (!java.util.Objects.equals(nz(before.getAddress()), nz(after.getAddress()))) changed.add("address");
        if (!java.util.Objects.equals(nz(before.getPhone()), nz(after.getPhone()))) changed.add("phone");

        var current = jdbc.queryForList("SELECT display_json, customer_id, status FROM counter_sessions WHERE id=? FOR UPDATE", sessionId);
        if (current.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        /* 🔴 書く直前に、この受付の客が（顧客を更新している間に）別人へ替わっていないか・受付が終わっていないかを錠の下で確かめる。
           食い違えば例外で取引ごと戻す（主档の更新も巻き戻る）。別人の主档を書いたまま訂正層だけ別人へ載せない */
        Long lockedCustomer = current.getFirst().get("customer_id") instanceof Number n ? n.longValue() : null;
        if (!java.util.Objects.equals(lockedCustomer, customerId) || List.of("CANCELLED", "EXPIRED").contains(String.valueOf(current.getFirst().get("status"))))
            throw new IllegalStateException("受付のお客様が変わりました。開き直してください");
        ObjectNode display = object(current.getFirst().get("display_json"));
        JsonNode existing = display.path(KEY);
        if (changed.isEmpty()) return new Result(after, existing.isMissingNode() ? JSON.nullNode() : existing);

        ObjectNode correction = JSON.createObjectNode();
        ObjectNode fields = existing.path("fields").isObject() ? ((ObjectNode) existing.get("fields")).deepCopy() : JSON.createObjectNode();
        for (String f : changed) fields.put(f, "name".equals(f) ? after.getName() : "address".equals(f) ? after.getAddress() : after.getPhone());
        ArrayNode history = existing.path("history").isArray() ? ((ArrayNode) existing.get("history")).deepCopy() : JSON.createArrayNode();
        var at = LocalDateTime.now(JST).toString();
        ObjectNode entry = JSON.createObjectNode().put("at", at).put("operatorId", actor.operatorId()).put("operatorName", actor.name());
        ArrayNode names = entry.putArray("fields");
        changed.forEach(names::add);
        history.add(entry);
        correction.put("version", UUID.randomUUID().toString()).put("at", at)
                .put("operatorId", actor.operatorId()).put("operatorName", actor.name());
        correction.set("fields", fields);
        correction.set("history", history);
        display.set(KEY, correction);
        jdbc.update("UPDATE counter_sessions SET display_json=?, updated_at=? WHERE id=?",
                display.toString(), LocalDateTime.now(JST), sessionId);
        return new Result(after, correction);
    }

    /**
     * OCR 平板 v3.2 T3a ⑥「顧客マスタに登録する」: 客が平板で<b>書いた</b>住所を、主档に住所が<b>無い</b>個人へだけ、
     * 操作員が押した保存で登録する（草稿 v3.2 第六節⑥・10-10 裁定 1b「補った住所は自動では主档へ書かない。書くなら操作員が明示で登録」）。
     *
     * <p>上書きはしない（主档に住所があれば断る）。法人は {@link CustomerService#updateContactInfo} が断る（会社の本店所在地へ
     * 運転手の住所を入れない）。客が署名した申告は読むだけ。留痕は updateContactInfo の CONTACT_INFO_CHANGE。</p>
     */
    @Transactional
    public CustomerDTO registerDeclaredAddress(UUID sessionId, CurrentActor actor) {
        var row = lockedOrRead(sessionId, actor, false);
        if (Boolean.TRUE.equals(row.get("test_mode"))) throw new IllegalStateException("テストの受付では客户档案を更新できません");
        Long customerId = row.get("customer_id") instanceof Number n ? n.longValue() : null;
        if (customerId == null) throw new IllegalStateException("先にお客様を確定してください");
        JsonNode declared = object(row.get("submitted_json")).path("declared");
        if ("CORPORATE".equals(declared.path("party").asText())) throw new IllegalStateException("法人の受付の住所は顧客マスタへ登録しません");
        String address = effective((String) row.get("display_json"), "address", declared.path("address").asText("")).trim();
        if (address.isEmpty()) throw new IllegalStateException("お客様の住所がまだありません");
        CustomerDTO master = customers.getById(customerId);
        if (master.getAddress() != null && !master.getAddress().isBlank())
            throw new IllegalStateException("顧客マスタには既に住所があります（上書きしません）");
        var update = new CustomerContactInfoUpdateRequest();
        update.setExpectedName(master.getName());
        update.setExpectedAddress(master.getAddress());
        update.setExpectedPhone(master.getPhone());
        update.setAddress(address);
        update.setCounterSessionId(sessionId);
        return customers.updateContactInfo(customerId, update, actor.name());
    }

    /** 訂正層を重ねた「実効の」値。訂正が無ければ declaredValue のまま */
    public static String effective(String displayJson, String field, String declaredValue) {
        if (displayJson == null || displayJson.isBlank() || !FIELDS.contains(field)) return declaredValue;
        try {
            JsonNode v = JSON.readTree(displayJson).path(KEY).path("fields").path(field);
            return v.isTextual() && !v.asText().isBlank() ? v.asText() : declaredValue;
        } catch (Exception e) {
            return declaredValue;
        }
    }

    private java.util.Map<String, Object> lockedOrRead(UUID sessionId, CurrentActor actor, boolean lock) {
        if (actor == null || actor.operatorId() == null || !(actor.isAdmin() || "OPERATOR".equals(actor.role())))
            throw new ForbiddenOperationException("受付の操作権限を確認してください");
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?" + (lock ? " FOR UPDATE" : ""), sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        var row = rows.getFirst();
        Number owner = (Number) row.get("operator_id");
        if (!actor.isAdmin() && (owner == null || actor.operatorId().longValue() != owner.longValue()))
            throw new ForbiddenOperationException("他の操作員の受付です");
        return row;
    }

    private static String nz(String s) { return s == null ? "" : s.trim(); }

    private static ObjectNode object(Object raw) {
        try {
            JsonNode node = raw == null ? null : JSON.readTree(raw.toString());
            return node instanceof ObjectNode o ? o : JSON.createObjectNode();
        } catch (Exception e) {
            return JSON.createObjectNode();
        }
    }
}
