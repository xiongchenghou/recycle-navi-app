package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * 🔴 OCR の「会社名の確認」（大王 2026-10-18 問答卡・草稿 v2 https://claude.ai/artifact/6VzvtQxvLgrxkwPmjZk9E3 ・10-19「照 v2 做」）。
 *
 * <p>法人の受付では、客は個人の確認より先に「お取引先の会社名」を見て「はい、次へ」／「違います」／「自分で直す」を押す。
 * 状態は受付の {@code display_json} の {@link #KEY} に<b>サーバだけが</b>書く（PC の送り直しでは消えない ——
 * {@code CounterSessionService#updateDisplay} が前の値を残す）。</p>
 *
 * <ul>
 *   <li><b>CONFIRMED</b> — 客が「はい、次へ」を押した、または自分で直した（直した名は即座に主档へ・旧名は「以前の名前」へ）</li>
 *   <li><b>DISPUTED</b> — 客が「違います」を押した。OCR は「係員が確認しています」で待ち、PC 右上に札が出る</li>
 *   <li><b>PENDING</b> — 係員が PC で応じた（直した／このままで OK）。OCR はもう一度 ① を出す（「係員が直しました」）</li>
 * </ul>
 *
 * <p>⚠️ 法定の本人確認の時刻はここでは刻まない（個人確認頁へ入ったとき {@code markStep} が刻む）。
 * ⚠️ 保存・印刷の門にはしない（「宁可记错，也不能挡营业」）—— 未確認でも PC は今までどおり進められる。</p>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class CounterCompanyCheckService {
    public static final String KEY = "companyCheck";
    public static final String CONFIRMED = "CONFIRMED";
    public static final String DISPUTED = "DISPUTED";
    public static final String PENDING = "PENDING";
    /** 札を出す窓（署名の札と同じ 12 時間） */
    static final long CUE_WINDOW_HOURS = 12;
    /** 客が直した会社の監査に残す「誰が」 */
    static final String CUSTOMER_ACTOR = "お客様（OCR）";

    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final CustomerService customers;
    private final CounterSessionService sessions;

    public enum Action { CONFIRM, DISPUTE, EDIT }

    /** PC 右上の札 1 件。⚠️ 運転手（個人）の名前は入れない（裁定 B-5）。会社名は PC のタブにも出ている値 */
    public record CompanyCheckCue(UUID sessionId, String pcTabKey, String plateNo, String state, Long companyId,
                                  String name, String oldName, boolean editedByCustomer, boolean acked, LocalDateTime at) {}

    /** OCR（端末）から: 客の 3 つの釦。冪等（同じ押下の送り直しは成功で返す） */
    @Transactional
    public void customerAction(UUID sessionId, UUID deviceId, Action action, String expectedName, String newName) {
        if (action == null) throw new IllegalArgumentException("操作を指定してください");
        Map<String, Object> row = lockForDevice(sessionId, deviceId);
        ObjectNode display = object(row.get("display_json"));
        Long companyId = companyId(row, display);
        if (companyId == null) throw new IllegalStateException("この受付には会社が指定されていません");
        String current = display.path("company").path("name").asText("").trim();
        ObjectNode check = sameCompany(display, companyId) ? (ObjectNode) display.get(KEY) : JSON.createObjectNode();
        String now = LocalDateTime.now(JST).toString();
        switch (action) {
            case CONFIRM -> {
                if (DISPUTED.equals(check.path("state").asText())) throw new IllegalStateException("係員が会社名を確認しています");
                if (CONFIRMED.equals(check.path("state").asText())) return;
                requireShownName(expectedName, current);
                check.put("state", CONFIRMED).put("name", current).put("confirmedAt", now);
            }
            case DISPUTE -> {
                String state = check.path("state").asText();
                if (DISPUTED.equals(state)) return;
                if (CONFIRMED.equals(state)) throw new IllegalStateException("会社名はもう確認済みです");
                requireShownName(expectedName, current);
                check.put("state", DISPUTED).put("name", current).put("disputedAt", now);
                check.remove("staffFixed");
            }
            case EDIT -> {
                if (row.get("signed_at") != null) throw new IllegalStateException("署名の後は会社名を直せません");
                String state = check.path("state").asText();
                if (DISPUTED.equals(state)) throw new IllegalStateException("係員が会社名を確認しています");
                String target = newName == null ? "" : newName.trim();
                // 送り直し: もう直してある（今の名前が送られた新名）なら成功で返す
                if (CONFIRMED.equals(state) && check.path("editedByCustomer").asBoolean() && target.equals(current)) return;
                if (CONFIRMED.equals(state)) throw new IllegalStateException("会社名はもう確認済みです");
                requireShownName(expectedName, current);
                if (target.equals(current)) {
                    check.put("state", CONFIRMED).put("name", current).put("confirmedAt", now);
                } else {
                    String saved = customers.renameCompanyFromCounter(companyId, current, target,
                            CUSTOMER_ACTOR, CustomerService.SOURCE_OCR_COMPANY).getName();
                    companyNode(display).put("name", saved);
                    check.put("state", CONFIRMED).put("name", saved).put("oldName", current)
                            .put("editedByCustomer", true).put("confirmedAt", now).put("editedAt", now);
                    check.remove("acked");
                    log.info("counter company renamed by customer session={} company={}", sessionId, companyId);
                }
            }
        }
        check.put("companyId", companyId);
        display.set(KEY, check);
        write(sessionId, display);
    }

    /**
     * PC（JWT）から: 「違います」への応答。{@code newName} があれば主档を直してから OCR へ戻す、無ければ「このままで OK」。
     * どちらも OCR はもう一度 ① を出す（客が「はい、次へ」を押すまで個人確認へは進まない）。
     */
    @Transactional
    public void staffResolve(UUID sessionId, String pcTabKey, String newName, String operatorName) {
        Map<String, Object> row = lockActive(sessionId);
        if (pcTabKey == null || !pcTabKey.equals(row.get("pc_tab_key")))
            throw new IllegalStateException("この受付は別のタブのものです");
        ObjectNode display = object(row.get("display_json"));
        Long companyId = companyId(row, display);
        if (companyId == null || !sameCompany(display, companyId)) throw new IllegalStateException("会社名の確認は求められていません");
        ObjectNode check = (ObjectNode) display.get(KEY);
        if (PENDING.equals(check.path("state").asText()) && check.path("staffFixed").asBoolean()) return;
        if (!DISPUTED.equals(check.path("state").asText())) throw new IllegalStateException("会社名の確認は求められていません");
        String current = display.path("company").path("name").asText("").trim();
        String target = newName == null ? "" : newName.trim();
        if (!target.isEmpty() && !target.equals(current)) {
            String saved = customers.renameCompanyFromCounter(companyId, current, target,
                    operatorName, CustomerService.SOURCE_OCR_COMPANY_STAFF).getName();
            companyNode(display).put("name", saved);
            check.put("oldName", current).put("staffRenamed", true);
            current = saved;
        }
        check.put("state", PENDING).put("name", current).put("staffFixed", true)
                .put("staffFixedAt", LocalDateTime.now(JST).toString());
        display.set(KEY, check);
        write(sessionId, display);
    }

    /** PC（JWT）から: 「お客様が会社名を直しました」の札を閉じる（主档はもう直っている・何も戻さない） */
    @Transactional
    public void ackEdit(UUID sessionId, String pcTabKey) {
        var rows = jdbc.queryForList("SELECT pc_tab_key, display_json FROM counter_sessions WHERE id = ? FOR UPDATE", sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        if (pcTabKey == null || !pcTabKey.equals(rows.getFirst().get("pc_tab_key")))
            throw new IllegalStateException("この受付は別のタブのものです");
        ObjectNode display = object(rows.getFirst().get("display_json"));
        if (!(display.get(KEY) instanceof ObjectNode check) || check.path("acked").asBoolean()) return;
        check.put("acked", true);
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
    }

    /**
     * {@code GET /counter/device-state} に載せる札。「違います」（受付中のものだけ）と「客が直した」（閉じるまで・伝票へ
     * 受け取られた後も 12 時間は残す —— 開単頁の「お客様が訂正」の小字もこれを読む）。古い順。
     */
    @Transactional(readOnly = true)
    public List<CompanyCheckCue> cuesOn(UUID deviceId) {
        if (deviceId == null) return List.of();
        var rows = jdbc.queryForList(
                "SELECT id, pc_tab_key, plate_no, status, display_json FROM counter_sessions "
                        + "WHERE device_id = ? AND status IN ('PENDING', 'IN_PROGRESS', 'COMPLETED') "
                        + "AND updated_at > ? AND display_json LIKE ?",
                deviceId, LocalDateTime.now(JST).minusHours(CUE_WINDOW_HOURS), "%\"" + KEY + "\"%");
        List<CompanyCheckCue> out = new ArrayList<>();
        for (var row : rows) {
            JsonNode display = object(row.get("display_json"));
            JsonNode check = display.path(KEY);
            String state = check.path("state").asText();
            boolean edited = check.path("editedByCustomer").asBoolean();
            boolean active = !"COMPLETED".equals(row.get("status"));
            if (!(DISPUTED.equals(state) && active) && !edited) continue;
            LocalDateTime at = time(check.path(edited ? "editedAt" : "disputedAt").asText(null));
            out.add(new CompanyCheckCue((UUID) row.get("id"), (String) row.get("pc_tab_key"), (String) row.get("plate_no"),
                    state, check.hasNonNull("companyId") ? check.path("companyId").asLong() : null,
                    check.path("name").asText(null), check.path("oldName").asText(null), edited,
                    check.path("acked").asBoolean(), at));
        }
        out.sort((a, b) -> Objects.compare(a.at(), b.at(), java.util.Comparator.nullsLast(java.util.Comparator.naturalOrder())));
        return out;
    }

    /**
     * 受付の会社。快速署名（CORPORATE_QUICK）は受付の顧客＝会社、それ以外は PC が挂けた法人（{@code partyKind=CORPORATE} の
     * {@code pcCustomerId}）—— 平板の {@code counterPcCompanyId} と同じ線。
     */
    static Long companyId(Map<String, Object> row, JsonNode display) {
        if (CounterQuickVisitService.QUICK.equals(row.get("reception_mode")))
            return row.get("customer_id") instanceof Number id ? id.longValue() : null;
        if (!"CORPORATE".equals(display.path("partyKind").asText())) return null;
        JsonNode id = display.path("pcCustomerId");
        return id.canConvertToLong() && id.asLong() > 0 ? id.asLong() : null;
    }

    /** 記録が今の会社のものか（PC が会社を付け替えたら前の確認は効かない） */
    static boolean sameCompany(JsonNode display, Long companyId) {
        JsonNode check = display.path(KEY);
        return check.isObject() && companyId != null && check.path("companyId").canConvertToLong()
                && check.path("companyId").asLong() == companyId;
    }

    /**
     * PC がまだ旧い会社名を積んで送ってきたとき（客が直した後・PC の顧客がまだ読み直されていない）に、直した名へ差し替える。
     * {@code CounterSessionService#updateDisplay} から呼ぶ。旧名と一致するときだけ —— PC が別の名前を送ったら PC が正しい。
     */
    static void keepCorrectedName(JsonNode previous, ObjectNode incoming) {
        JsonNode check = previous.path(KEY);
        if (!check.isObject() || !check.hasNonNull("oldName") || !check.hasNonNull("name")) return;
        if (!(incoming.get("company") instanceof ObjectNode company)) return;
        if (check.path("oldName").asText().equals(company.path("name").asText(null)))
            company.put("name", check.path("name").asText());
    }

    /** 客が見て押した会社名が今の表示と同じか（PC が押す前に名前を替えていたら、見ていない名前を確認・訂正したことにしない） */
    private static void requireShownName(String expectedName, String current) {
        if (expectedName == null || !expectedName.trim().equals(current))
            throw new IllegalStateException("会社名が変わりました。画面を確かめてください");
    }

    private static ObjectNode companyNode(ObjectNode display) {
        return display.get("company") instanceof ObjectNode company ? company : display.putObject("company");
    }

    private Map<String, Object> lockForDevice(UUID sessionId, UUID deviceId) {
        sessions.requirePurchaseSession(sessionId, deviceId);
        var rows = jdbc.queryForList("SELECT id, status, display_json, reception_mode, customer_id, signed_at, pc_tab_key "
                + "FROM counter_sessions WHERE id = ? AND device_id = ? FOR UPDATE", sessionId, deviceId);
        if (rows.isEmpty() || !List.of("PENDING", "IN_PROGRESS").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        return rows.getFirst();
    }

    private Map<String, Object> lockActive(UUID sessionId) {
        var rows = jdbc.queryForList("SELECT id, status, display_json, reception_mode, customer_id, signed_at, pc_tab_key "
                + "FROM counter_sessions WHERE id = ? FOR UPDATE", sessionId);
        if (rows.isEmpty() || !List.of("PENDING", "IN_PROGRESS").contains(rows.getFirst().get("status")))
            throw new ResourceNotFoundException("この受付はすでに終了しています");
        return rows.getFirst();
    }

    private void write(UUID sessionId, ObjectNode display) {
        jdbc.update("UPDATE counter_sessions SET display_json = ?, updated_at = ? WHERE id = ?",
                display.toString(), LocalDateTime.now(JST), sessionId);
        sessions.wakeWaitersAfterCommit();
    }

    private static LocalDateTime time(String at) {
        if (at == null || at.isBlank()) return null;
        try { return LocalDateTime.parse(at); } catch (Exception notTime) { return null; }
    }

    private static ObjectNode object(Object json) {
        if (json == null || json.toString().isBlank()) return JSON.createObjectNode();
        try {
            JsonNode node = JSON.readTree(json.toString());
            return node instanceof ObjectNode o ? o : JSON.createObjectNode();
        } catch (Exception broken) { return JSON.createObjectNode(); }
    }
}
