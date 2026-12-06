package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.IdDocumentExpiry;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.imageio.ImageIO;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;

/** 指定した顧客の旧表写し。画像の存在や過去の REVIEW は、本次の同人判断ではない。 */
@Service
@RequiredArgsConstructor
public class CounterStoredFrontDocumentService {
    static final String PROOF = "storedFrontAdoption";
    // 同じ受付は採用後も capture-time CAS を必須にする。client は設定・解除できない。
    static final String SOURCE_CONTEXT_REQUIRED = "storedFrontSourceContextRequired";
    /** 目視照合で採用した旧写しの来歴。「確認済みの写し（STORED_REVIEWED_FRONT）」と名乗らない（人の確認は無かった） */
    static final String VISUAL_BASIS = "STORED_FRONT_VISUAL_MATCH";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;

    public record Adoption(String pcTabKey, UUID deviceId, Long customerId,
                           String accountSelectionVersion, String vehicleVersion,
                           Long sourceDocumentId, String sourceVersion, Boolean samePerson, Boolean testMode,
                           /** システム自動採用の印（大王 2026-10-07 Q-17 留痕）。人が押したときは null/false */
                           Boolean automatic,
                           /** 目視照合（大王 2026-10-10 v3）: 厳密な条件を満たさない旧写しを、操作員が顔を見て「同じ方です」と押した印 */
                           Boolean visualMatch) {
        public Adoption(String pcTabKey, UUID deviceId, Long customerId, String accountSelectionVersion, String vehicleVersion,
                        Long sourceDocumentId, String sourceVersion, Boolean samePerson, Boolean testMode, Boolean automatic) {
            this(pcTabKey, deviceId, customerId, accountSelectionVersion, vehicleVersion, sourceDocumentId, sourceVersion,
                    samePerson, testMode, automatic, null);
        }
    }

    @Transactional(readOnly = true)
    public ObjectNode qualification(UUID id, String tab, CurrentActor actor) {
        var visit = visit(id, false);
        requireOwner(visit, tab, actor);
        requireOpen(visit);
        var out = context(visit);
        var master = customer(number(visit.get("customer_id")));
        String subject = subjectReason(visit, master);
        if (subject != null) return out.put("eligible", false).put("reason", subject);
        var adopted = validatedAdoption(jdbc,visit);
        if (adopted != null) return out.put("eligible",true).put("alreadyAdopted",true).set("adoption",adopted);
        // 読めなかった預かり（客が置いたが読めなかった）は「今回の証件」ではない —— 採用の時に外す（2026-10-17）
        if (CounterSessionService.attachedIntakeHolds(jdbc, visit.get("intake_id"))) return out.put("eligible",false).put("reason","CURRENT_DOCUMENT_EXISTS");
        var source = source(number(visit.get("customer_id")), false);
        if (source == null) return out.put("eligible", false).put("reason", "NO_STORED_FRONT")
                .put("expiryState", IdDocumentExpiry.State.NONE.name());
        return describe(out, source, visit);
    }

    /**
     * 「証明書がない」の札に「前回の写しを使う」を出すか（2026-10-17 草稿 v2）。資格（{@link #qualification}）と同じ判定を、
     * 操作員・タブの確かめ抜きで読むだけ —— 採用そのものは今までどおりタブの {@link #adopt} が持ち主・版を確かめて行う。
     * 目視照合で採用できる写しも「使える」に数える（操作員が顔を見て決める道が在る）。
     */
    @Transactional(readOnly = true)
    public boolean storedCopyUsable(UUID id) {
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?", id);
        if (rows.isEmpty() || rows.getFirst().get("customer_id") == null) return false;
        var visit = rows.getFirst();
        if (subjectReason(visit, customer(number(visit.get("customer_id")))) != null) return false;
        if (validatedAdoption(jdbc, visit) != null) return true;
        if (CounterSessionService.attachedIntakeHolds(jdbc, visit.get("intake_id"))) return false;
        var source = source(number(visit.get("customer_id")), false);
        if (source == null) return false;
        var out = describe(context(visit), source, visit);
        return out.path("eligible").asBoolean() || out.path("visualAdoptable").asBoolean();
    }

    @Transactional
    public ObjectNode adopt(UUID id, Adoption request, CurrentActor actor) {
        if (request == null || !Boolean.TRUE.equals(request.samePerson()))
            throw new IllegalArgumentException("今回のお客様が同じご本人であることを確認してください");
        requireHumanForVisual(request.automatic(), request.visualMatch());
        var initial = visit(id, false);
        requireOwner(initial, request.pcTabKey(), actor);
        CounterSessionService.lockCustomerRows(jdbc, number(initial.get("customer_id")));
        var visit = visit(id, true);
        // 🔴 読めなかった預かりが結び付いたままだと「今回の読み取りが始まっています」で断ってしまう（本番 10-17）。外して読み直す
        if (CounterSessionService.detachUnreadIntake(jdbc, id)) visit = visit(id, true);
        requireOwner(visit, request.pcTabKey(), actor);
        requireOpen(visit);
        if (!Objects.equals(number(initial.get("customer_id")), number(visit.get("customer_id"))))
            throw changed("受付のお客様が更新されました");
        var current = context(visit);
        if (!Objects.equals(request.deviceId(), visit.get("device_id"))
                || !Objects.equals(request.customerId(), number(visit.get("customer_id")))
                || request.testMode() == null || request.testMode() != test(visit)
                || blank(request.accountSelectionVersion()) || blank(request.vehicleVersion())
                || !Objects.equals(request.accountSelectionVersion(), current.path("accountSelectionVersion").asText())
                || !Objects.equals(request.vehicleVersion(), current.path("vehicleVersion").asText()))
            throw changed("元の受付・端末・お客様・車両の版が更新されました");
        String subject = subjectReason(visit, customer(request.customerId()));
        if (subject != null) throw changed("旧写しを採用できません");   // 理由の英字コードは画面へ出さない（資格の応答の reason で言い分ける）
        var display = object(visit.get("display_json"));
        ObjectNode previous = validatedAdoption(jdbc, visit);
        if (previous != null) {
            if (!Objects.equals(number(previous.get("sourceDocumentId")),request.sourceDocumentId())
                    || !Objects.equals(request.sourceVersion(),previous.path("sourceVersion").asText())
                    || !request.accountSelectionVersion().equals(previous.path("accountSelectionVersion").asText())
                    || !request.vehicleVersion().equals(previous.path("vehicleVersion").asText()))
                throw changed("すでに別の写しを採用しています。読み直してください");
            return previous.deepCopy();
        }
        var source = source(request.customerId(), true);
        if (source == null) throw changed("採用する表写しがありません");
        var qualification = describe(context(visit), source, visit);
        boolean visual = visualAccepted(qualification, request.visualMatch());
        if (!(qualification.path("eligible").asBoolean() || visual)
                || !Objects.equals(request.sourceDocumentId(), number(source.get("id")))
                || !Objects.equals(request.sourceVersion(), qualification.path("sourceVersion").asText()))
            throw changed("指定した表写しまたは確認資料が更新されました（" + qualification.path("reason").asText() + "）");

        if (visit.get("intake_id") != null || display.hasNonNull("restartScanner")
                || display.hasNonNull("manualSourceSessionId"))
            throw changed("今回の読み取りまたは申告が始まっています。旧写しへ置き換えられません");

        LocalDateTime now = LocalDateTime.now(JST);
        long copied = copy(source, visit, actor, now);
        var copy = jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?", copied);
        var proof = JSON.createObjectNode().put("schemaVersion", 1)
                .put("sessionId", id.toString()).put("newIntakeId", copied).put("customerId", request.customerId())
                .put("deviceId", request.deviceId().toString()).put("pcTabKey", request.pcTabKey())
                .put("accountSelectionVersion", request.accountSelectionVersion()).put("vehicleVersion", request.vehicleVersion())
                .put("sourceDocumentId", request.sourceDocumentId()).put("sourceVersion", request.sourceVersion())
                .put("sourceImageDigest", qualification.path("sourceImageDigest").asText())
                .put("newIntakeVersion", contentVersion(copy))
                .put("adoptedByOperatorId", actor.operatorId()).put("adoptedAt", now.toString())
                .put("testMode",test(visit)).put("samePerson", true).put("historicalBasis", visual ? VISUAL_BASIS : "STORED_REVIEWED_FRONT").put("reusedStoredDocument", true).put("scannedToday", false)
                .put("reviewedAt", Objects.toString(source.get("ocr_reviewed_at"), null))
                .put("reviewedBy", Objects.toString(source.get("ocr_reviewed_by"), null))
                .put("expiryState", qualification.path("expiryState").asText()).put("businessDate", LocalDate.now(JST).toString());
        if (visual) proof.put("visualMatch", true).put("unmetReason", qualification.path("reason").asText());
        display.set(PROOF, proof);
        display.put(SOURCE_CONTEXT_REQUIRED, true);
        int updated = jdbc.update("UPDATE counter_sessions SET intake_id=?,display_json=?,updated_at=? WHERE id=? AND intake_id IS NULL",
                copied, display.toString(), now, id);
        if (updated != 1) throw changed("今回の読み取りが更新されました");
        // 実際に採用した源・新預かり・操作員を同じ取引で記録する。顧客主档/旧写しの日付は変えない。
        jdbc.update("INSERT INTO customer_id_document_audit(customer_id,document_id,intake_id,action,document_side,"
                + "actor_operator_id,actor_login_code,actor_name,actor_role,detail,created_at) VALUES (?,?,?,'ATTACH','FRONT',?,?,?,?,?,?)",
                request.customerId(), request.sourceDocumentId(), copied, actor.operatorId(), actor.loginCode(),
                // SF1: session, full source/copy hashes, server account/vehicle UUIDs, known facts.
                // 277 ASCII characters for server-generated versions; varchar(300), with no truncation.
                actor.name(), actor.role(), "SF1;s=" + id
                        + ";src=" + proof.path("sourceVersion").asText()
                        + ";copy=" + proof.path("newIntakeVersion").asText()
                        + ";a=" + proof.path("accountSelectionVersion").asText()
                        + ";v=" + proof.path("vehicleVersion").asText()
                        + ";same=1;scan=0;t=" + (proof.path("testMode").asBoolean() ? "1" : "0")
                        // 自動採用の印（+7 文字。上の 277 文字＋これで varchar(300) に収まる）
                        + (Boolean.TRUE.equals(request.automatic()) ? ";auto=1" : "")
                        // 目視照合の印（+6 文字。自動採用とは同時に付かない）
                        + (visual ? ";vis=1" : ""), now);
        sessions.wakeWaitersAfterCommit();
        return proof.deepCopy();
    }

    // ───────────────────────────── 司機直接署名（Q-21・大王 2026-10-07） ─────────────────────────────
    // 法人の候補行で PC が司機を選んだ受付に、その司機の保存済み表写しを採用して、iPad が確認頁を飛ばして署名へ進めるようにする。
    // 個人の経路（上）とは別の口径（会社・司機 contact_id・司機档案との照合）なので、同じ関数を広げず並べて持つ。
    // 台帳は「旧写し再利用・本日提示なし・署名のみ」と読む（申告・本日提示と名乗らない）。

    public record DriverAdoption(String pcTabKey, UUID deviceId, Long customerId, Long contactId, String driverVersion,
                                 Long sourceDocumentId, String sourceVersion, Boolean testMode, Boolean automatic,
                                 /** 目視照合（v3）: 個人の {@link Adoption#visualMatch} と同じ */
                                 Boolean visualMatch) {
        public DriverAdoption(String pcTabKey, UUID deviceId, Long customerId, Long contactId, String driverVersion,
                              Long sourceDocumentId, String sourceVersion, Boolean testMode, Boolean automatic) {
            this(pcTabKey, deviceId, customerId, contactId, driverVersion, sourceDocumentId, sourceVersion, testMode, automatic, null);
        }
    }

    @Transactional(readOnly = true)
    public ObjectNode driverQualification(UUID id, String tab, CurrentActor actor) {
        var visit = visit(id, false);
        requireOwner(visit, tab, actor);
        requireOpen(visit);
        var out = driverContext(visit);
        String subject = driverSubjectReason(visit);
        if (subject != null) return out.put("eligible", false).put("reason", subject);
        var display = object(visit.get("display_json"));
        if (display.hasNonNull(CounterSessionService.DRIVER_DIRECT_SIGN)) {
            return out.put("eligible", true).put("alreadyAdopted", true).set("adoption", display.get(CounterSessionService.DRIVER_DIRECT_SIGN));
        }
        if (CounterSessionService.attachedIntakeHolds(jdbc, visit.get("intake_id"))) return out.put("eligible", false).put("reason", "CURRENT_DOCUMENT_EXISTS");
        long contactId = display.path("contact").path("id").asLong();
        var source = driverSource(number(visit.get("customer_id")), contactId, false);
        if (source == null) return out.put("eligible", false).put("reason", "NO_STORED_FRONT");
        return driverDescribe(out, source, visit, contactId);
    }

    /**
     * 写しの条件と「写しの人＝その司機」の条件を合わせて言う。目視照合（v3）は、写しが硬い理由を持たず、
     * 人の照合で残るのが「生年月日を確かめられない」だけのとき（または写しの人の確認だけが無いとき）に限る。
     * 氏名・生年月日が<b>食い違う</b>写しは別人なので目視にも回さない。
     */
    private ObjectNode driverDescribe(ObjectNode out, Map<String,Object> source, Map<String,Object> visit, long contactId) {
        var described = describe(out, source, visit);
        String sourceReason = described.path("reason").isNull() ? null : described.path("reason").asText(null);
        if (sourceReason != null && !VISUAL_MATCH_REASONS.contains(sourceReason)) return described.put("visualAdoptable", false);
        String person = driverPersonReason(source, contactId);
        if (person != null && !VISUAL_MATCH_REASONS.contains(person))
            return described.put("eligible", false).put("reason", person).put("visualAdoptable", false);
        described.put("driverVersion", driverVersion(visit, source, contactId));
        if (sourceReason == null && person == null) return described.put("visualAdoptable", false);
        return described.put("eligible", false).put("reason", sourceReason != null ? sourceReason : person)
                .put("historicalBasis", "UNQUALIFIED_STORED_FRONT").put("visualAdoptable", true);
    }

    @Transactional
    public ObjectNode adoptDriver(UUID id, DriverAdoption request, CurrentActor actor) {
        if (request == null || request.contactId() == null || request.customerId() == null || request.deviceId() == null
                || request.testMode() == null || blank(request.driverVersion()) || blank(request.sourceVersion()))
            throw new IllegalArgumentException("司機の指定が不足しています");
        requireHumanForVisual(request.automatic(), request.visualMatch());
        var initial = visit(id, false);
        requireOwner(initial, request.pcTabKey(), actor);
        CounterSessionService.lockCustomerRows(jdbc, number(initial.get("customer_id")));
        var visit = visit(id, true);
        // 🔴 読めなかった預かりが結び付いたままだと「今回の読み取りが始まっています」で断ってしまう（本番 10-17）。外して読み直す
        if (CounterSessionService.detachUnreadIntake(jdbc, id)) visit = visit(id, true);
        requireOwner(visit, request.pcTabKey(), actor);
        requireOpen(visit);
        if (!Objects.equals(request.customerId(), number(visit.get("customer_id")))
                || !Objects.equals(request.deviceId(), visit.get("device_id")) || request.testMode() != test(visit))
            throw changed("元の受付・端末・お客様が更新されました");
        String subject = driverSubjectReason(visit);
        if (subject != null) throw changed("司機の旧写しを採用できません");   // 同上
        var display = object(visit.get("display_json"));
        long contactId = display.path("contact").path("id").asLong();
        if (contactId != request.contactId()) throw changed("受付の司機が更新されました");
        var previous = display.get(CounterSessionService.DRIVER_DIRECT_SIGN);
        if (previous != null && previous.isObject()) {
            if (!Objects.equals(number(previous.get("sourceDocumentId")), request.sourceDocumentId())
                    || !request.driverVersion().equals(previous.path("driverVersion").asText()))
                throw changed("すでに別の写しを採用しています。読み直してください");
            return ((ObjectNode) previous).deepCopy();
        }
        var source = driverSource(request.customerId(), contactId, true);
        if (source == null) throw changed("採用する表写しがありません");
        var qualification = driverDescribe(driverContext(visit), source, visit, contactId);
        boolean visual = visualAccepted(qualification, request.visualMatch());
        if (!(qualification.path("eligible").asBoolean() || visual)
                || !Objects.equals(request.sourceDocumentId(), number(source.get("id")))
                || !Objects.equals(request.sourceVersion(), qualification.path("sourceVersion").asText())
                || !request.driverVersion().equals(qualification.path("driverVersion").asText()))
            throw changed("指定した表写しまたは司機の版が更新されました（" + qualification.path("reason").asText("") + "）");
        if (visit.get("intake_id") != null) throw changed("今回の読み取りが始まっています。旧写しへ置き換えられません");

        LocalDateTime now = LocalDateTime.now(JST);
        long copied = copyDriver(source, visit, actor, now, contactId);
        var copy = jdbc.queryForMap("SELECT * FROM customer_id_document_intake WHERE id=?", copied);
        var names = jdbc.queryForMap("SELECT c.name AS company, k.name AS driver FROM customers c, customer_contacts k WHERE c.id=? AND k.id=?",
                request.customerId(), contactId);
        var stamp = JSON.createObjectNode().put("schemaVersion", 1)
                .put("sessionId", id.toString()).put("customerId", request.customerId()).put("contactId", contactId)
                .put("companyName", Objects.toString(names.get("company"), "")).put("driverName", Objects.toString(names.get("driver"), ""))
                .put("driverVersion", request.driverVersion()).put("newIntakeId", copied)
                .put("newIntakeVersion", contentVersion(copy))
                .put("sourceDocumentId", request.sourceDocumentId()).put("sourceVersion", request.sourceVersion())
                .put("sourceImageDigest", qualification.path("sourceImageDigest").asText())
                .put("adoptedByOperatorId", actor.operatorId()).put("adoptedAt", now.toString())
                .put("testMode", test(visit)).put("historicalBasis", visual ? VISUAL_BASIS : "STORED_REVIEWED_FRONT")
                .put("reusedStoredDocument", true).put("scannedToday", false);
        if (visual) stamp.put("visualMatch", true).put("unmetReason", qualification.path("reason").asText());
        display.set(CounterSessionService.DRIVER_DIRECT_SIGN, stamp);
        int updated = jdbc.update("UPDATE counter_sessions SET intake_id=?,display_json=?,updated_at=? WHERE id=? AND intake_id IS NULL",
                copied, display.toString(), now, id);
        if (updated != 1) throw changed("今回の読み取りが更新されました");
        jdbc.update("INSERT INTO customer_id_document_audit(customer_id,document_id,intake_id,action,document_side,"
                + "actor_operator_id,actor_login_code,actor_name,actor_role,detail,created_at) VALUES (?,?,?,'ATTACH','FRONT',?,?,?,?,?,?)",
                request.customerId(), request.sourceDocumentId(), copied, actor.operatorId(), actor.loginCode(), actor.name(), actor.role(),
                "DD1;s=" + id + ";c=" + contactId + ";src=" + request.sourceVersion() + ";copy=" + stamp.path("newIntakeVersion").asText()
                        + ";scan=0;t=" + (test(visit) ? "1" : "0") + (Boolean.TRUE.equals(request.automatic()) ? ";auto=1" : "")
                        + (visual ? ";vis=1" : ""), now);
        sessions.wakeWaitersAfterCommit();
        return stamp.deepCopy();
    }

    private ObjectNode driverContext(Map<String,Object> visit) {
        var display = object(visit.get("display_json"));
        var out = JSON.createObjectNode().put("sessionId", visit.get("id").toString())
                .put("deviceId", visit.get("device_id").toString()).put("pcTabKey", Objects.toString(visit.get("pc_tab_key"), ""))
                .put("businessDate", LocalDate.now(JST).toString()).put("testMode", test(visit)).put("expiryState", "NONE")
                .put("contactId", display.path("contact").path("id").asLong(0));
        if (visit.get("customer_id") == null) out.putNull("customerId"); else out.put("customerId", number(visit.get("customer_id")));
        return out;
    }

    /** 法人の標準受付で、PC が選んだ司機（会社のもの）が載っていること。個人・販売・簡易受付は対象外。 */
    private String driverSubjectReason(Map<String,Object> visit) {
        var display = object(visit.get("display_json"));
        Long customerId = number(visit.get("customer_id"));
        var master = customer(customerId);
        if (master == null || master.get("merged_into_customer_id") != null) return "CUSTOMER_CHANGED";
        /* 🔴 法人かは統一の判定で（区分が空なら社名の法人格・登録番号で推定）。生産は customer_kind が全件ほぼ NULL で、
           区分だけを見ると全法人が「法人でない」になり、司機の直接署名が一度も働かなかった（2026-10-08 本番・Q 報告 3193） */
        if (!com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate((String) master.get("customer_kind"),
                (String) master.get("name"), (String) master.get("invoice_registration"))) return "NOT_CORPORATE_CUSTOMER";
        if (Boolean.TRUE.equals(master.get("is_test")) && !test(visit)) return "TEST_CUSTOMER_IN_LIVE";
        if (!"STANDARD".equals(visit.get("reception_mode")) || "SALE".equals(display.path("mode").asText())
                || !"CORPORATE".equals(display.path("partyKind").asText()))
            return "NOT_CORPORATE_RECEPTION";
        long contactId = display.path("contact").path("id").asLong(0);
        if (contactId <= 0 || customerId == null) return "DRIVER_NOT_CHOSEN";
        Integer own = jdbc.queryForObject("SELECT COUNT(*) FROM customer_contacts WHERE id=? AND customer_id=?",
                Integer.class, contactId, customerId);
        if (own == null || own != 1) return "DRIVER_NOT_OF_COMPANY";
        // 🔴 大王 2026-10-12: 司機の氏名が無ければ「扫过」と見ない（住所は写しの読みでも足りる・describe）
        String driverName = jdbc.queryForObject("SELECT name FROM customer_contacts WHERE id=?", String.class, contactId);
        if (blank(driverName)) return "MASTER_PROFILE_INCOMPLETE";
        if (display.hasNonNull("restartScanner") || display.hasNonNull("manualSourceSessionId")) return "RESCAN_OR_MANUAL_STARTED";
        return null;
    }

    /** 「証件に載っている人＝その司機档案」。別の司機の写しが選ばれた司機へ挂かるのを防ぐ。 */
    private String driverPersonReason(Map<String,Object> source, long contactId) {
        var contact = jdbc.queryForList("SELECT name, birth_date FROM customer_contacts WHERE id=?", contactId);
        if (contact.size() != 1) return "DRIVER_NOT_OF_COMPANY";
        String documentName = Objects.toString(source.get("id_name"), null);
        if (blank(documentName)) documentName = IdDocumentOcrJson.read(source.get("ocr_json")).name();
        if (blank(documentName)) return "DRIVER_DOCUMENT_NAME_UNKNOWN";
        var stored = contact.getFirst();
        // 旧字体・異体字（髙/高・﨑/崎…）は同じ人。老客の認人と同じ口径（CounterDocumentMatch.nameKey・Q-20261009-05 D）
        if (!com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(documentName)
                .equals(com.scrapmetalrecycling.util.CounterDocumentMatch.nameKey(Objects.toString(stored.get("name"), ""))))
            return "DRIVER_DOCUMENT_PERSON_MISMATCH";
        /* 🔴 生年月日は<b>両方に在って一致</b>したときだけ通す（A 審 c1・同名異人を姓名だけで同一人にしない）。
           どちらかが空なら「確かめられない」ので自動採用しない（通常の iPad 読み取りへ戻る・保存は止めない）。 */
        var documentBirth = source.get("id_birth_date");
        if (stored.get("birth_date") == null || documentBirth == null) return "DRIVER_BIRTH_UNVERIFIED";
        // 氏名の食い違いと別の理由にする（画面とログで「名前が違う」と「生年月日が違う」を見分ける）
        if (!stored.get("birth_date").toString().equals(documentBirth.toString()))
            return "DRIVER_DOCUMENT_BIRTH_MISMATCH";
        return null;
    }

    private Map<String,Object> driverSource(Long customerId, long contactId, boolean lock) {
        if (customerId == null) return null;
        var rows = jdbc.queryForList("SELECT * FROM customer_id_documents WHERE customer_id=? AND contact_id=? AND side='FRONT'"
                + (lock ? " FOR UPDATE" : ""), customerId, contactId);
        return rows.size() == 1 ? rows.getFirst() : null;
    }

    /** 受付・会社・司機・車両・写しの内容をまとめた版。どれかが変われば採用は 409 で読み直しになる。 */
    private String driverVersion(Map<String,Object> visit, Map<String,Object> source, long contactId) {
        var display = object(visit.get("display_json"));
        var data = JSON.createObjectNode().put("session", visit.get("id").toString())
                .put("customer", Objects.toString(visit.get("customer_id"), "")).put("contact", contactId)
                .put("plate", Objects.toString(visit.get("plate_no"), ""))
                .put("source", sourceVersion(source)).put("test", test(visit))
                .put("updated", Objects.toString(jdbc.queryForObject("SELECT updated_at FROM customer_contacts WHERE id=?", Object.class, contactId), ""));
        for (String key : List.of("plateRegion", "plateClass", "plateKana")) data.put(key, display.path(key).asText(""));
        return digest(data.toString());
    }

    private long copyDriver(Map<String,Object> source, Map<String,Object> visit, CurrentActor actor, LocalDateTime now, long contactId) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no,side,doc_type,mime,byte_size,sha256,"
                + "image_bytes,source,doc_no,expires_on,ocr_status,ocr_json,ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,"
                + "id_name,id_name_kana,id_address,id_birth_date,attached_customer_id,attached_at,attached_by_name,"
                + "created_by_operator_id,created_by_name,created_at,is_test) "
                + "SELECT ?,d.side,d.doc_type,d.mime,d.byte_size,d.sha256,d.image_bytes,'COUNTER',d.doc_no,d.expires_on,"
                + "'DONE',d.ocr_json,d.ocr_extracted_at,d.ocr_reviewed_at,d.ocr_reviewed_by,d.id_name,d.id_name_kana,"
                + "d.id_address,d.id_birth_date,d.customer_id,?,?,?,?,?,? FROM customer_id_documents d "
                + "JOIN customers c ON c.id=d.customer_id WHERE d.id=? AND d.customer_id=? AND d.contact_id=? AND d.side='FRONT' "
                + "AND d.ocr_status='DONE' AND d.ocr_json IS NOT NULL AND COALESCE(OCTET_LENGTH(d.image_bytes),0)>0 "
                + "AND c.merged_into_customer_id IS NULL AND (d.is_test=FALSE OR ?) RETURNING id",
                Long.class, visit.get("plate_no"), now, CounterSessionService.REUSED_FRONT_MARK, actor.operatorId(),
                actor.name(), now, test(visit), source.get("id"), visit.get("customer_id"), contactId, test(visit));
    }

    private long copy(Map<String,Object> source, Map<String,Object> visit, CurrentActor actor, LocalDateTime now) {
        return jdbc.queryForObject("INSERT INTO customer_id_document_intake (plate_no,side,doc_type,mime,byte_size,sha256,"
                + "image_bytes,source,doc_no,expires_on,ocr_status,ocr_json,ocr_extracted_at,ocr_reviewed_at,ocr_reviewed_by,"
                + "id_name,id_name_kana,id_address,id_birth_date,attached_customer_id,attached_at,attached_by_name,"
                + "created_by_operator_id,created_by_name,created_at,is_test) "
                + "SELECT ?,d.side,d.doc_type,d.mime,d.byte_size,d.sha256,d.image_bytes,'COUNTER',d.doc_no,d.expires_on,"
                + "'DONE',d.ocr_json,d.ocr_extracted_at,d.ocr_reviewed_at,d.ocr_reviewed_by,d.id_name,d.id_name_kana,"
                + "d.id_address,d.id_birth_date,d.customer_id,?,?,?,?,?,? FROM customer_id_documents d "
                + "JOIN customers c ON c.id=d.customer_id WHERE d.id=? AND d.customer_id=? AND "
                + StoredFrontDocumentEligibility.forModeParameter() + " RETURNING id",
                Long.class, visit.get("plate_no"), now, CounterSessionService.REUSED_FRONT_MARK, actor.operatorId(),
                actor.name(), now, test(visit), source.get("id"), visit.get("customer_id"), test(visit));
    }

    private ObjectNode describe(ObjectNode out, Map<String,Object> source, Map<String,Object> visit) {
        var day = LocalDate.now(JST);
        LocalDate expiry = source.get("expires_on") instanceof java.sql.Date d ? d.toLocalDate() : null;
        out.put("sourceDocumentId", number(source.get("id"))).put("sourceVersion", sourceVersion(source))
                .put("sourceImageDigest", imageDigest(source)).put("sourceTest", Boolean.TRUE.equals(source.get("is_test")))
                .put("expiryState", IdDocumentExpiry.state(expiry, bytes(source).length > 0, day).name());
        if (expiry == null) out.putNull("expiresOn"); else out.put("expiresOn", expiry.toString());
        String reason = documentReason(source, customer(number(visit.get("customer_id"))), test(visit), day);
        return out.put("eligible", reason == null).put("reason", reason)
                .put("visualAdoptable", reason != null && VISUAL_MATCH_REASONS.contains(reason))
                .put("historicalBasis", reason == null ? "STORED_REVIEWED_FRONT" : "UNQUALIFIED_STORED_FRONT").put("requiresSamePersonConfirmation", true)
                .put("requiresNewSignature", true).put("canRescan", true);
    }

    /** 写しそのものの理由（硬い理由→人の確認）に、住所・期限の理由を重ねる。受付後の資格（describe）と渡す前の予告（preview）が同じこれを使う */
    private static String documentReason(Map<String,Object> source, Map<String,Object> master, boolean test, LocalDate day) {
        LocalDate expiry = source.get("expires_on") instanceof java.sql.Date d ? d.toLocalDate() : null;
        String reason = sourceReason(source, test);
        // 🔴 大王 2026-10-12: 住所がどこにも無い・期限切れ・期限不明の写しは「扫过」と見ない（freshnessReason）
        if (reason == null || VISUAL_MATCH_REASONS.contains(reason)) {
            String fresh = freshnessReason(source, master, IdDocumentExpiry.state(expiry, imageLength(source) > 0, day));
            if (fresh != null) reason = fresh;
        }
        return reason;
    }

    /**
     * 「OCR へ渡す」を押す前の予告（裁定349〔仮番〕・大王 2026-12-06「每次都像是开盲盒一样」）。押した後に {@link #qualification} が
     * 自動採用を決めるのと<b>同じ判定</b>（顧客の主档・写し・住所・期限）を、受付を作る前に読むだけ。
     * 受付の形（販売・法人・PC の選び方）は PC が自分で知っているので見ない。読み取り専用・何も書かない。
     */
    @Transactional(readOnly = true)
    public ObjectNode preview(Long customerId, boolean testMode) {
        var out = JSON.createObjectNode().put("testMode", testMode).put("expiryState", IdDocumentExpiry.State.NONE.name());
        if (customerId == null) return out.putNull("customerId").put("eligible", false).put("reason", "NO_CUSTOMER");
        out.put("customerId", customerId);
        var master = customer(customerId);
        out.put("phonePresent", master != null && !blank(Objects.toString(master.get("phone"), null)));
        String subject = masterReason(master, testMode);
        if (subject != null) return out.put("eligible", false).put("reason", subject);
        var source = source(customerId, false);
        if (source == null) return out.put("eligible", false).put("reason", "NO_STORED_FRONT");
        var day = LocalDate.now(JST);
        LocalDate expiry = source.get("expires_on") instanceof java.sql.Date d ? d.toLocalDate() : null;
        out.put("expiryState", IdDocumentExpiry.state(expiry, bytes(source).length > 0, day).name());
        String reason = documentReason(source, master, testMode, day);
        return out.put("eligible", reason == null).put("reason", reason)
                .put("visualAdoptable", reason != null && VISUAL_MATCH_REASONS.contains(reason));
    }

    /**
     * 候補一覧用の一括の予告（A 審査 c349）。{@link #preview} と同じ判定を、客ごと {@code [live の理由, test の理由]}（使えるなら null）で返す。
     * <p>画像の本体は Java へ運ばず、大きさと要約（sha256）を DB で計算して見る。デコードはしない
     * （候補 50 人ぶん毎回デコードすると検索ごとに約 2 秒増える）。問い合わせは客の数によらず 2 本。</p>
     */
    @Transactional(readOnly = true)
    public Map<Long, String[]> candidateReasons(java.util.Collection<Long> customerIds) {
        List<Long> ids = customerIds == null ? List.of() : customerIds.stream().filter(Objects::nonNull).distinct().toList();
        if (ids.isEmpty()) return Map.of();
        String marks = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        Map<Long, Map<String,Object>> masters = new java.util.HashMap<>();
        for (var row : jdbc.queryForList("SELECT id,customer_kind,name,address,phone,invoice_registration,merged_into_customer_id,is_test "
                + "FROM customers WHERE id IN (" + marks + ")", ids.toArray())) masters.put(number(row.get("id")), row);
        Map<Long, List<Map<String,Object>>> sources = new java.util.HashMap<>();
        for (var row : jdbc.queryForList("SELECT id,customer_id,side,doc_type,mime,byte_size,sha256,doc_no,expires_on,ocr_status,ocr_json,"
                + "ocr_reviewed_at,ocr_reviewed_by,ocr_extracted_at,is_test,"
                + "COALESCE(OCTET_LENGTH(image_bytes),0) AS " + SUMMARY_LENGTH + ",ENCODE(SHA256(image_bytes),'hex') AS " + SUMMARY_DIGEST + " "
                + "FROM customer_id_documents WHERE customer_id IN (" + marks + ") AND side='FRONT' AND contact_id IS NULL", ids.toArray()))
            sources.computeIfAbsent(number(row.get("customer_id")), k -> new java.util.ArrayList<>()).add(row);
        var day = LocalDate.now(JST);
        Map<Long, String[]> out = new java.util.LinkedHashMap<>();
        for (Long id : ids) {
            var master = masters.get(id);
            var rows = sources.get(id);
            // source() と同じく、表の写しがちょうど 1 枚のときだけ「在る」
            var source = rows != null && rows.size() == 1 ? rows.getFirst() : null;
            String[] reasons = new String[2];
            for (int i = 0; i < 2; i++) {
                boolean test = i == 1;
                String reason = masterReason(master, test);
                if (reason == null) reason = source == null ? "NO_STORED_FRONT" : documentReason(source, master, test, day);
                reasons[i] = reason;
            }
            out.put(id, reasons);
        }
        return out;
    }

    /**
     * 「扫过」と見てよいか（大王 2026-10-12）。目視照合にも回さない理由だけを返す。
     * <ul>
     *   <li>住所: 主档か写しの読みのどちらかに在れば足りる（生産 10-12: 有効な写し 550 枚のうち主档に住所があるのは 299 —
     *       住所は写しにしか無い客が多い。「没有地址」は「どこにも無い」の意）</li>
     *   <li>期限切れ → 今回読ませる（問答卡「过期的要重新扫」）。期限が読めない写しも、確かめられないので読ませる
     *       （裁定 21 の「UNKNOWN は失格ではない」は台帳の書き方の話。新しく読ませれば期限は確かめられる）。顔が同じでも期限は顔では判らない</li>
     * </ul>
     */
    private static String freshnessReason(Map<String,Object> source, Map<String,Object> master, IdDocumentExpiry.State expiryState) {
        String masterAddress = master == null ? null : Objects.toString(master.get("address"), null);
        if (blank(masterAddress) && blank(IdDocumentOcrJson.read(source.get("ocr_json")).address())) return "MASTER_PROFILE_INCOMPLETE";
        if (expiryState == IdDocumentExpiry.State.EXPIRED) return "FRONT_EXPIRED";
        if (expiryState != IdDocumentExpiry.State.VALID) return "FRONT_EXPIRY_UNKNOWN";
        return null;
    }

    /**
     * 目視照合（大王 2026-10-10 v3）で採用してよい「満たしていない条件」。読取内容を人が確認していない（またはその確認が古い）だけで、
     * 写しの画像・読取内容そのものは揃っている。操作員が写しの顔を見て同じ方と判断すれば採用できる。
     * 🔴 画像が壊れている・テストの写し・読取内容が欠けている・別人と判る写しはここに入れない（見ても判断できない／判断が要らない）。
     */
    static final Set<String> VISUAL_MATCH_REASONS = Set.of("MATERIAL_NOT_REVIEWED", "REVIEW_VERSION_UNKNOWN",
            "REVIEW_STALE_FOR_CURRENT_MATERIAL", "DRIVER_BIRTH_UNVERIFIED");

    /** 硬い理由（画像・テスト・読取内容）を先に、人の確認（目視で代えられる）を後に見る。逆だと壊れた画像が「未確認」として目視に回る */
    private static String sourceReason(Map<String,Object> source, boolean test) {
        String hard = hardSourceReason(source, test);
        return hard != null ? hard : reviewReason(source);
    }

    private static String hardSourceReason(Map<String,Object> source, boolean test) {
        if (Boolean.TRUE.equals(source.get("is_test")) && !test) return "TEST_DOCUMENT_IN_LIVE";
        if (!"DONE".equals(source.get("ocr_status"))) return "OCR_NOT_DONE";
        if (!object(source.get("ocr_json")).isEmpty()) {
            var read = IdDocumentOcrJson.read(source.get("ocr_json"));
            if (blank(read.name()) || (blank(read.address()) && blank(Objects.toString(source.get("doc_no"), null))))
                return "IDENTITY_MATERIAL_INCOMPLETE";
        } else return "OCR_MATERIAL_INVALID";
        return imageReason(source);
    }

    private static String reviewReason(Map<String,Object> source) {
        if (source.get("ocr_reviewed_at") == null || blank(Objects.toString(source.get("ocr_reviewed_by"), null)))
            return "MATERIAL_NOT_REVIEWED";
        if (!(source.get("ocr_extracted_at") instanceof Timestamp extracted)
                || !(source.get("ocr_reviewed_at") instanceof Timestamp reviewed))
            return "REVIEW_VERSION_UNKNOWN";
        if (reviewed.toLocalDateTime().isBefore(extracted.toLocalDateTime()))
            return "REVIEW_STALE_FOR_CURRENT_MATERIAL";
        return null;
    }

    private static String imageReason(Map<String,Object> source) {
        int length = imageLength(source);
        if (length == 0 || length > CustomerIdDocumentService.MAX_IMAGE_BYTES)
            return "IMAGE_MISSING_OR_OVERSIZED";
        if (!Objects.equals(number(source.get("byte_size")), (long)length)) return "IMAGE_SIZE_MISMATCH";
        boolean summary = isSummary(source);
        String actualDigest = summary ? Objects.toString(source.get(SUMMARY_DIGEST), null) : imageDigest(source);
        if (!Objects.equals(actualDigest, source.get("sha256"))) return "IMAGE_DIGEST_MISMATCH";
        if (!List.of("image/png","image/jpeg").contains(Objects.toString(source.get("mime"),""))) return "IMAGE_UNREADABLE";
        // 候補一覧（要約の行）は画像を開かない（A c349: 50 人で約 2 秒）。開いて確かめるのは釦の予告と受付後だけ。
        // 要約が保存時の sha256 と一致している＝保存された時と同じ中身なので、ここで食い違うのは保存時に既に壊れていた写しだけ
        if (summary) return null;
        try {
            if (ImageIO.read(new ByteArrayInputStream(bytes(source))) == null) return "IMAGE_UNREADABLE";
        } catch (Exception ex) { return "IMAGE_UNREADABLE"; }
        return null;
    }

    /** 候補一覧の要約の行（画像を運ばない）に付ける列名。{@code SELECT *} の行には無い */
    private static final String SUMMARY_LENGTH = "image_len";
    private static final String SUMMARY_DIGEST = "image_sha";
    private static boolean isSummary(Map<String,Object> source) { return source.containsKey(SUMMARY_LENGTH); }
    private static int imageLength(Map<String,Object> source) {
        if (isSummary(source)) { Long n = number(source.get(SUMMARY_LENGTH)); return n == null ? 0 : n.intValue(); }
        return bytes(source).length;
    }

    private static String subjectReason(Map<String,Object> visit, Map<String,Object> master) {
        String person = masterReason(master, test(visit));
        if (person != null) return person;
        var display = object(visit.get("display_json"));
        if (!"STANDARD".equals(visit.get("reception_mode")) || "SALE".equals(display.path("mode").asText())
                || "CORPORATE".equals(display.path("partyKind").asText()) || display.hasNonNull("company")
                || display.hasNonNull("contact") || display.path("partySelection").hasNonNull("companyId"))
            return "NOT_PERSONAL_RECEPTION";
        if (!display.path(CounterTransactionProfileService.SEED).isObject()
                || display.path(CounterTransactionProfileService.SEED).path("accountId").asLong(-1) != number(visit.get("customer_id")))
            return "ACCOUNT_CONTEXT_MISSING";
        return null;
    }

    /** 顧客の主档だけで決まる理由（受付の形は見ない）。{@link #preview} と受付後の {@link #subjectReason} が共有する */
    private static String masterReason(Map<String,Object> master, boolean test) {
        if (master == null || master.get("merged_into_customer_id") != null) return "CUSTOMER_CHANGED";
        // 🔴 区分が空の客を「個人」と決めつけない: 統一の判定（空なら社名の法人格・登録番号で推定）で法人なら対象外
        if (com.scrapmetalrecycling.util.CustomerCategoryResolver.isCorporate((String) master.get("customer_kind"),
                (String) master.get("name"), (String) master.get("invoice_registration")))
            return "NOT_PERSONAL_CUSTOMER";
        if (Boolean.TRUE.equals(master.get("is_test")) && !test) return "TEST_CUSTOMER_IN_LIVE";
        // 🔴 大王 2026-10-12「没有姓名，没有地址，都要扫描」: 主档に氏名が無い客は「扫过」と見ない（住所は写しの読みでも足りる・describe）
        if (blank(Objects.toString(master.get("name"), null))) return "MASTER_PROFILE_INCOMPLETE";
        return null;
    }

    private static ObjectNode context(Map<String,Object> visit) {
        var seed = object(visit.get("display_json")).path(CounterTransactionProfileService.SEED);
        var out = JSON.createObjectNode().put("sessionId", visit.get("id").toString())
                .put("deviceId", visit.get("device_id").toString()).put("pcTabKey", Objects.toString(visit.get("pc_tab_key"),""))
                .put("accountSelectionVersion", seed.path("accountSelectionVersion").asText())
                .put("vehicleVersion", seed.path("vehicleVersion").asText())
                .put("businessDate", LocalDate.now(JST).toString()).put("testMode", test(visit)).put("expiryState", "NONE");
        if (visit.get("customer_id") == null) out.putNull("customerId"); else out.put("customerId", number(visit.get("customer_id")));
        out.set("vehicle", seed.path("vehicle").deepCopy());
        return out;
    }

    private Map<String,Object> customer(Long id) {
        if (id == null) return null;
        var rows = jdbc.queryForList("SELECT id,customer_kind,name,address,phone,invoice_registration,merged_into_customer_id,is_test FROM customers WHERE id=?", id);
        return rows.isEmpty() ? null : rows.getFirst();
    }
    private Map<String,Object> source(Long customerId, boolean lock) {
        var rows = jdbc.queryForList("SELECT * FROM customer_id_documents WHERE customer_id=? AND side='FRONT' AND contact_id IS NULL"
                + (lock ? " FOR UPDATE" : ""), customerId);
        return rows.size() == 1 ? rows.getFirst() : null;
    }
    private Map<String,Object> visit(UUID id, boolean lock) {
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?" + (lock ? " FOR UPDATE" : ""), id);
        if (rows.isEmpty()) throw new ResourceNotFoundException("この受付はありません");
        return rows.getFirst();
    }
    private static void requireOwner(Map<String,Object> visit, String tab, CurrentActor actor) {
        if (actor == null || actor.operatorId() == null || !List.of("ADMIN","OPERATOR").contains(actor.role())
                || !Objects.equals(actor.operatorId(), number(visit.get("operator_id")))
                || blank(tab) || !tab.equals(visit.get("pc_tab_key")))
            throw new ForbiddenOperationException("元の操作員と元のタブの受付で確認してください");
    }
    private void requireOpen(Map<String,Object> visit) {
        if (!List.of("PENDING","IN_PROGRESS").contains(visit.get("status")) || !"PROFILE".equals(visit.get("step"))
                || !(visit.get("expires_at") instanceof Timestamp expires) || !expires.toLocalDateTime().isAfter(LocalDateTime.now(JST))
                || visit.get("signed_at") != null || visit.get("consent_agreed_at") != null || visit.get("collected_at") != null
                || visit.get("submitted_at") != null || visit.get("slip_id") != null
                || Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) "
                    + "OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,visit.get("id"),visit.get("id"))))
            /* 🔴 「旧写しの内容が変わった」（STORED_DOCUMENT_CHANGED）と<b>別の符号</b>（Q-20261009-05 E1）。同じ符号だと画面は
               「内容が変わった」として再確認・読み取りの釦を出し、記入済みの伝票に意味のない帯が残った。画面はこの符号で黙って閉じる。
               共用の changed() は変えない（iPad 側と署名の保存がその符号に依存している） */
            throw new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT, "COUNTER_SESSION_CLOSED",
                    "終了・署名済み・期限切れの受付です");
    }

    /** この server proof が現在の独立した預かりを指すか。後日更新された旧槽を読み直さない。 */
    static ObjectNode validatedAdoption(JdbcTemplate jdbc, Map<String,Object> visit) {
        return validatedAdoption(jdbc,visit,false);
    }

    /**
     * Explicit CURRENT rescan only: historical adoption vehicle stays unchanged.
     * Current vehicle is independently CAS-checked here; this source-only branch is never used for signing/adoption.
     */
    static ObjectNode validatedRescanSource(JdbcTemplate jdbc,Map<String,Object> visit,
                                            CounterSessionService.DocumentSourceContext expected) {
        var seed=object(visit.get("display_json")).path(CounterTransactionProfileService.SEED);
        if(expected==null || expected.intakeId()==null || expected.testMode()==null
                || !"IN_PROGRESS".equals(visit.get("status")) || !"PROFILE".equals(visit.get("step"))
                || !(visit.get("expires_at") instanceof Timestamp expires) || !expires.toLocalDateTime().isAfter(LocalDateTime.now(JST))
                || visit.get("signed_at")!=null || visit.get("consent_agreed_at")!=null || visit.get("submitted_at")!=null
                || visit.get("collected_at")!=null || visit.get("slip_id")!=null
                || !Objects.equals(expected.intakeId(),number(visit.get("intake_id")))
                || expected.testMode()!=test(visit)
                || !Objects.equals(expected.accountSelectionVersion(),seed.path("accountSelectionVersion").asText(null))
                || !Objects.equals(expected.vehicleVersion(),seed.path("vehicleVersion").asText(null))
                || Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) "
                    +"OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,visit.get("id"),visit.get("id"))))
            throw changed("現在の未署名資料を確認してから読み直してください");
        var proof=validatedAdoption(jdbc,visit,true);
        if(proof==null || !Objects.equals(expected.sourceVersion(),proof.path("newIntakeVersion").asText()))
            throw changed("読み直す資料の版が更新されました");
        return proof;
    }

    private static ObjectNode validatedAdoption(JdbcTemplate jdbc,Map<String,Object> visit,boolean currentExplicitRescan) {
        var node = object(visit.get("display_json")).get(PROOF);
        if (node == null || node.isNull()) return null;
        if (!(node instanceof ObjectNode proof) || proof.path("schemaVersion").asInt() != 1
                || !proof.path("samePerson").asBoolean() || !proof.path("reusedStoredDocument").asBoolean()
                || proof.path("scannedToday").asBoolean(true) || proof.has("presentedToday")
                || !("STORED_REVIEWED_FRONT".equals(proof.path("historicalBasis").asText())
                    || (VISUAL_BASIS.equals(proof.path("historicalBasis").asText()) && proof.path("visualMatch").asBoolean()))
                || !visit.get("id").toString().equals(proof.path("sessionId").asText())
                || !Objects.equals(number(visit.get("intake_id")), number(proof.get("newIntakeId")))
                || !Objects.equals(number(visit.get("customer_id")), number(proof.get("customerId")))
                || !visit.get("device_id").toString().equals(proof.path("deviceId").asText())
                || !Objects.equals(visit.get("pc_tab_key"), proof.path("pcTabKey").asText())
                || !Objects.equals(number(visit.get("operator_id")), number(proof.get("adoptedByOperatorId")))
                || blank(proof.path("vehicleVersion").asText())
                || blank(proof.path("adoptedAt").asText())) throw changed("採用した旧写しの控えが現在の受付と一致しません");
        var seed = object(visit.get("display_json")).path(CounterTransactionProfileService.SEED);
        if (!proof.path("accountSelectionVersion").equals(seed.path("accountSelectionVersion"))
                || (!currentExplicitRescan && !proof.path("vehicleVersion").equals(seed.path("vehicleVersion")))
                || proof.path("testMode").asBoolean() != test(visit))
            throw changed("採用後にお客様・車両・営業の回が更新されました");
        var copies = jdbc.queryForList("SELECT * FROM customer_id_document_intake WHERE id=?",visit.get("intake_id"));
        if (copies.size() != 1) throw changed("採用した旧写しの預かりがありません");
        var copy = copies.getFirst();
        if (!"COUNTER".equals(copy.get("source")) || !"FRONT".equals(copy.get("side"))
                || !"DONE".equals(copy.get("ocr_status"))
                || !Objects.equals(number(copy.get("created_by_operator_id")),number(proof.get("adoptedByOperatorId")))
                || !CounterSessionService.REUSED_FRONT_MARK.equals(copy.get("attached_by_name"))
                || !Objects.equals(number(copy.get("attached_customer_id")),number(visit.get("customer_id")))
                || !Objects.equals(test(visit),Boolean.TRUE.equals(copy.get("is_test")))
                || !proof.path("sourceImageDigest").asText().equals(imageDigest(copy))
                || !proof.path("newIntakeVersion").asText().equals(contentVersion(copy)))
            throw changed("採用した旧写しの内容が更新されました");
        return proof.deepCopy();
    }

    public record PlateFollow(String pcTabKey, Long customerId, String plateNo) {}
    private static final java.util.regex.Pattern PLATE_NO = java.util.regex.Pattern.compile("[0-9]{1,4}");

    /**
     * PC の操作員が車牌を直した: 同じ写しのまま採用を新しい車両の版へ進める（大王 2026-11-06 問答卡「不再确认，直接签」）。
     *
     * <p>🔴 これが無いと採用の控えが古い版のまま残り、客の署名も PC の明細も 409（STORED_DOCUMENT_CHANGED）で止まる。
     * 車牌は車の属性で、本人の照合（写し・客・端末・営業の回）とは別物なので、照合の項目はそのまま効かせる。
     * 進めるのは直前まで今の版だった採用だけ。iPad 側の経路（deviceId あり）は通さない —— 客の入力は 10-18 以降の本番に無く、
     * そちらの版ずれは今までどおり採用を読み直しにする。署名に凍結した控え（counter_signatures）には触らない。</p>
     */
    static void operatorPlateChanged(ObjectNode display, String plateNo, LocalDateTime now) {
        var seed = display.path(CounterTransactionProfileService.SEED);
        String before = seed.path("vehicleVersion").asText(null);
        JsonNode vehicleBefore = seed.path("vehicle").deepCopy();
        CounterTransactionProfileService.plateChanged(display, plateNo);
        var after = display.path(CounterTransactionProfileService.SEED);
        String version = after.path("vehicleVersion").asText(null);
        if (Objects.equals(before, version) || !(display.get(PROOF) instanceof ObjectNode proof)
                || !proof.path("vehicleVersion").asText("").equals(before)) return;
        proof.put("vehicleVersion", version);
        var edits = proof.withArray("vehicleEdits");
        var edit = edits.addObject().put("at", now.toString()).put("by", "OPERATOR").put("fromVersion", before).put("toVersion", version);
        edit.set("from", vehicleBefore);
        edit.set("to", after.path("vehicle").deepCopy());
    }

    /**
     * 採用後に PC で車号そのものを直したとき、受付の車号と iPad の表示を揃える（大王 2026-11-06 問答卡「受付跟着改，客人直接签」）。
     *
     * <p>🔴 受付の列 {@code plate_no} は「入っている車号は書き換えない（別の来場を混ぜない）」が規則で、<b>放開するのはここだけ</b>:
     * 同じ操作員・同じタブ・同じ客・旧写しを採用済み・未署名・伝票未結び付け。今の客本人の来場の番号を直すだけなので別の来場は混ざらない。
     * どれかが外れれば何も変えず followed=false を返す（署名後の直しは今までどおり保存の代替経路が持つ）。档案の車号は書かない（187・204）。</p>
     */
    @Transactional
    public ObjectNode followPlateNo(UUID id, PlateFollow request, CurrentActor actor) {
        String plate = request == null || request.plateNo() == null ? "" : request.plateNo().strip();
        if (!PLATE_NO.matcher(plate).matches()) throw new IllegalArgumentException("車号の形が違います");
        var initial = visit(id, false);
        requireOwner(initial, request.pcTabKey(), actor);
        CounterSessionService.lockCustomerRows(jdbc, number(initial.get("customer_id")));
        var visit = visit(id, true);
        requireOwner(visit, request.pcTabKey(), actor);
        var out = JSON.createObjectNode().put("followed", false);
        var display = object(visit.get("display_json"));
        if (!Objects.equals(request.customerId(), number(visit.get("customer_id"))) || !followable(visit)
                || display.hasNonNull(CounterSeparateVisitorService.VISITOR) || validatedAdoption(jdbc, visit) == null) return out;
        out.put("followed", true);
        if (plate.equals(Objects.toString(visit.get("plate_no"), "").strip())) return out;
        LocalDateTime now = LocalDateTime.now(JST);
        display.put("plateNo", plate);
        operatorPlateChanged(display, plate, now);
        jdbc.update("UPDATE counter_sessions SET plate_no=?,display_json=?,updated_at=? WHERE id=?", plate, display.toString(), now, id);
        jdbc.update("UPDATE customer_id_document_intake SET plate_no=? WHERE id=? AND attached_by_name=?",
                plate, visit.get("intake_id"), CounterSessionService.REUSED_FRONT_MARK);
        sessions.wakeWaitersAfterCommit();
        return out;
    }

    /** 客がまだ署名しておらず、伝票にも結ばれていない受付か */
    private boolean followable(Map<String,Object> visit) {
        return List.of("PENDING","IN_PROGRESS").contains(visit.get("status")) && visit.get("signed_at") == null
                && visit.get("collected_at") == null && visit.get("slip_id") == null
                && !Boolean.TRUE.equals(jdbc.queryForObject("SELECT EXISTS(SELECT 1 FROM counter_signatures WHERE session_id=?) "
                    + "OR EXISTS(SELECT 1 FROM counter_session_slips WHERE session_id=?)",Boolean.class,visit.get("id"),visit.get("id")));
    }

    /** Client が同名を送っても採用しない。源切替時は元の proof を引き継がない。 */
    static void preserveServerProof(JdbcTemplate jdbc, Map<String,Object> visit, ObjectNode incoming) {
        incoming.remove(List.of(PROOF, SOURCE_CONTEXT_REQUIRED));
        var server = object(visit.get("display_json"));
        var old = server.get(PROOF);
        if (server.path(SOURCE_CONTEXT_REQUIRED).asBoolean() || server.hasNonNull(PROOF))
            incoming.put(SOURCE_CONTEXT_REQUIRED, true);
        if (old == null || !old.isObject()) return;
        if (!Objects.equals(number(visit.get("intake_id")),number(old.get("newIntakeId")))
                || !Objects.equals(number(visit.get("customer_id")),number(old.get("customerId")))) return;
        incoming.set(PROOF, validatedAdoption(jdbc,visit));
    }

    private static String sourceVersion(Map<String,Object> source) {
        return digest(number(source.get("id")) + ":" + number(source.get("customer_id")) + ":" + source.get("contact_id")
                + ":" + source.get("is_test") + ":" + source.get("source") + ":" + source.get("created_at")
                + ":" + source.get("created_by_operator_id") + ":" + contentVersion(source));
    }
    private static String contentVersion(Map<String,Object> source) {
        var data = JSON.createObjectNode();
        for (String key : List.of("side","doc_type","mime","byte_size","sha256","doc_no","expires_on","ocr_status",
                "ocr_extracted_at","ocr_reviewed_at","ocr_reviewed_by","id_name","id_name_kana","id_address","id_birth_date"))
            data.put(key,Objects.toString(source.get(key),null));
        data.set("ocr",object(source.get("ocr_json")));
        data.put("imageDigest",imageDigest(source));
        return digest(data.toString());
    }
    private static byte[] bytes(Map<String,Object> source) {
        return source.get("image_bytes") instanceof byte[] b ? b : new byte[0];
    }
    private static String imageDigest(Map<String,Object> source) { return digest(bytes(source)); }
    private static String digest(String s) { return digest(s.getBytes(StandardCharsets.UTF_8)); }
    private static String digest(byte[] b) {
        try {return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(b));}
        catch (Exception ex) {throw new IllegalStateException(ex);}
    }
    /** 目視照合はシステムの自動採用と同時に名乗れない（機械は顔を見ていない） */
    private static void requireHumanForVisual(Boolean automatic, Boolean visualMatch) {
        if (Boolean.TRUE.equals(automatic) && Boolean.TRUE.equals(visualMatch))
            throw new IllegalArgumentException("目視照合は操作員が押したときだけです");
    }
    /** 厳密には使えないが目視で採用してよい写しを、操作員が目視照合として押したか */
    private static boolean visualAccepted(ObjectNode qualification, Boolean visualMatch) {
        return Boolean.TRUE.equals(visualMatch) && !qualification.path("eligible").asBoolean()
                && qualification.path("visualAdoptable").asBoolean();
    }
    private static boolean test(Map<String,Object> visit) {return Boolean.TRUE.equals(visit.get("test_mode"));}
    private static boolean blank(String s) {return s == null || s.isBlank();}
    private static Long number(Object value) {
        if(value instanceof Number n) return n.longValue();
        if(value instanceof JsonNode n && n.isIntegralNumber()) return n.longValue();
        return null;
    }
    private static ObjectNode object(Object raw) {
        try {
            JsonNode n = raw instanceof JsonNode j ? j : JSON.readTree(Objects.toString(raw,"{}"));
            return n instanceof ObjectNode o ? o.deepCopy() : JSON.createObjectNode();
        } catch(Exception ex) {return JSON.createObjectNode();}
    }
    private static CustomerIdDocumentService.IdDocumentException changed(String message) {
        return new CustomerIdDocumentService.IdDocumentException(HttpStatus.CONFLICT,"STORED_DOCUMENT_CHANGED",message);
    }
}
