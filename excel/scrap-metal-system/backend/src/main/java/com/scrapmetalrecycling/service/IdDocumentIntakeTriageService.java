package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IntakeTriage;
import com.scrapmetalrecycling.util.IntakeTriage.Bucket;
import com.scrapmetalrecycling.util.IntakeTriage.Verdict;
import com.scrapmetalrecycling.util.StrandedIntake;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.stream.Collectors;

/**
 * 顧客管理の「登録が必要な身分証の写し」と、夜の整理（大王 2026-10-30 問答卡・D 草稿 v1 FeAGVUxE8oJqwaAcMkRfrQ）。
 *
 * <p>頁には<b>人が手を動かす物だけ</b>を出し（{@link Bucket#NEEDS_HUMAN}）、残りは数だけ返す。
 * 振り分けの判断は {@link IntakeTriage}・渡してよいかは {@link StrandedIntake}・
 * 挂ける／消すそのものは {@link CustomerIdDocumentIntakeService#attach} / {@link CustomerIdDocumentIntakeService#delete}
 * —— <b>どれもここで書き直さない</b>（監査・台帳の門・テストの写しの扱いが向こうに在る）。</p>
 *
 * <h2>夜の整理（既定 OFF）</h2>
 *
 * <ul>
 *   <li>受付が完了して挂かり損ねた写しを、受付で決まっていた客へ挂ける（前の写しは預かりの表に画像が残る物だけ差し替える）</li>
 *   <li>撮り直しの捨て札を消す（撮ってから {@link IntakeTriage#RESCAN_WINDOW_MINUTES} 分より前の物だけ）</li>
 *   <li>取消・期限切れ・テスト等の写しを、本人確認記録の保存期間（{@link CustomerService#ID_DOCUMENT_RETENTION_YEARS} 年・
 *       オーナー裁定 2026-09-03）が過ぎたら消す</li>
 * </ul>
 *
 * <p>🔴 本番の写しを書き換える・消す仕事なので<b>開関 {@code app.id-document.intake.sweep.enabled} は既定 false</b>。
 * 配布後に ADMIN が {@code POST /id-document-intake/sweep?dryRun=true} で件数を確かめてから開ける。</p>
 */
@Slf4j
@Service
public class IdDocumentIntakeTriageService {

    static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final ObjectMapper JSON = new ObjectMapper();

    /** 夜の整理が誰の操作かを監査に残すための名義（人ではない） */
    static final CurrentActor SWEEP_ACTOR = new CurrentActor(null, "system", "自動整理", "SYSTEM", Set.of());

    private final JdbcTemplate jdbc;
    private final CustomerIdDocumentIntakeService intakes;
    private final boolean sweepEnabled;
    private final TransactionTemplate tx;

    public IdDocumentIntakeTriageService(JdbcTemplate jdbc, CustomerIdDocumentIntakeService intakes,
                                         PlatformTransactionManager txManager,
                                         @Value("${app.id-document.intake.sweep.enabled:false}") boolean sweepEnabled) {
        this.jdbc = jdbc;
        this.intakes = intakes;
        this.tx = new TransactionTemplate(txManager);
        this.sweepEnabled = sweepEnabled;
    }

    /**
     * 頁に出す 1 行。<b>画像も証件番号も含まない</b>（一覧の約束は {@link CustomerIdDocumentIntakeService#listPending} と同じ）。
     *
     * @param reason              なぜここに在るか（{@link IntakeTriage} の語彙・文言は画面が持つ）
     * @param sessionCustomerId   受付で PC が選んでいた客（無ければ null）。「この方へ登録」の候補に使う
     */
    public record TriageRow(long id, String plateNo, String side, String docType, String source,
                            String createdByName, LocalDateTime createdAt, String ocrName,
                            String reason, Long sessionCustomerId, String sessionCustomerName) {}

    /**
     * @param rows      人が手を動かす写し（古い順）
     * @param automatic 機械に任せる写しの数（{@code AUTO_ATTACH}・{@code RESCAN_DISCARD}・{@code DORMANT}・{@code IN_FLIGHT}）
     */
    public record TriageView(List<TriageRow> rows, Map<Bucket, Integer> automatic) {}

    /** 振り分けた 1 件（内部用・統合試験が競合を作るために読む） */
    public record Classified(TriageRow row, Verdict verdict) {}

    @Transactional(readOnly = true)
    public TriageView triage() {
        List<Classified> all = classifyAll();
        Map<Bucket, Integer> automatic = new EnumMap<>(Bucket.class);
        for (Bucket b : Bucket.values()) if (b != Bucket.NEEDS_HUMAN) automatic.put(b, 0);
        List<TriageRow> rows = new ArrayList<>();
        for (Classified c : all) {
            if (c.verdict().bucket() == Bucket.NEEDS_HUMAN) rows.add(c.row());
            else automatic.merge(c.verdict().bucket(), 1, Integer::sum);
        }
        return new TriageView(List.copyOf(rows), automatic);
    }

    /**
     * 材料を取る SQL。<b>判断は書かない</b>（WHERE は「まだ誰にも挂かっていない」だけ）。
     * 受付は 1 枚の預かりに複数ぶら下がり得るので、いちばん新しい 1 つを見る。
     */
    private static final String FACTS_SELECT = """
            SELECT i.id, i.plate_no, i.side, i.doc_type, i.source, i.created_by_name, i.created_at,
                   i.ocr_status, COALESCE(i.is_test, false) AS is_test, i.doc_no, i.ocr_json, i.id_name,
                   s.status AS session_status, COALESCE(s.test_mode, false) AS session_test,
                   s.customer_id AS session_customer_id, s.submitted_json,
                   c.name AS master_name, c.customer_kind, c.invoice_registration,
                   EXISTS (SELECT 1 FROM slip_legal_ledger l WHERE l.id_front_intake_id = i.id) AS used_by_ledger,
                   EXISTS (SELECT 1 FROM counter_intake_unattached_reviews r WHERE r.intake_id = i.id) AS reviewed,
                   CASE WHEN c.id IS NULL THEN 0 ELSE
                     (SELECT count(*) FROM customers d WHERE d.merged_into_customer_id IS NULL AND d.id <> c.id
                        AND NOT COALESCE(d.is_test, false)
                        AND regexp_replace(d.name, '[[:space:]　]', '', 'g') = regexp_replace(c.name, '[[:space:]　]', '', 'g'))
                   END AS same_name_others,
                   cd.id AS copy_id, cd.created_at AS copy_created_at,
                   (cd.id IS NOT NULL AND EXISTS (SELECT 1 FROM customer_id_document_intake k
                       WHERE k.id <> i.id AND k.sha256 = cd.sha256 AND k.image_bytes IS NOT NULL)) AS old_copy_kept,
                   (NULLIF(trim(i.plate_no), '') IS NOT NULL AND EXISTS (SELECT 1 FROM customers p
                       WHERE p.plate_no = i.plate_no AND p.merged_into_customer_id IS NULL
                         AND NOT COALESCE(p.is_test, false))) AS plate_has_customer,
                   sib.id AS sib_id, sib.doc_no AS sib_doc_no, sib.ocr_json AS sib_ocr_json
              FROM customer_id_document_intake i
              LEFT JOIN LATERAL (SELECT * FROM counter_sessions x WHERE x.intake_id = i.id
                                  ORDER BY x.created_at DESC LIMIT 1) s ON TRUE
              LEFT JOIN customers c ON c.id = s.customer_id
              LEFT JOIN LATERAL (SELECT d.id, d.created_at, d.sha256 FROM customer_id_documents d
                                  WHERE d.customer_id = c.id AND d.side = i.side AND d.contact_id IS NULL
                                    AND NOT COALESCE(d.is_test, false)
                                  ORDER BY d.created_at DESC LIMIT 1) cd ON TRUE
              -- 撮り直しの相手は同じ面だけ（表が挂かって裏が待っているのは撮り直しではなく対の片割れ）
              LEFT JOIN LATERAL (SELECT k.id, k.doc_no, k.ocr_json FROM customer_id_document_intake k
                                  WHERE k.id <> i.id AND NULLIF(trim(i.plate_no), '') IS NOT NULL
                                    AND k.side = i.side
                                    AND k.plate_no = i.plate_no AND k.attached_customer_id IS NOT NULL
                                    AND k.created_at BETWEEN i.created_at - make_interval(mins => ?)
                                                         AND i.created_at + make_interval(mins => ?)
                                  ORDER BY abs(extract(epoch FROM k.created_at - i.created_at)) LIMIT 1) sib ON TRUE
            """;

    private static final String FACTS = FACTS_SELECT + """
             WHERE i.attached_customer_id IS NULL
             ORDER BY i.created_at, i.id
            """;

    /** 1 件だけ取り直す（夜の整理が書く直前の再確認） */
    private static final String FACTS_ONE = FACTS_SELECT + """
             WHERE i.attached_customer_id IS NULL AND i.id = ?
            """;

    public List<Classified> classifyAll() {
        Map<Long, Boolean> shared = sharedMap();
        int window = IntakeTriage.RESCAN_WINDOW_MINUTES;
        return jdbc.queryForList(FACTS, window, window).stream().map(r -> classify(r, shared)).toList();
    }

    /** 跨ぎ（同じ証件が複数の客にぶら下がる）は行と行の間の性質。既存の一覧が数えた物をそのまま使う */
    private Map<Long, Boolean> sharedMap() {
        return intakes.listStranded().stream().collect(Collectors.toMap(
                CustomerIdDocumentIntakeService.StrandedSummary::intakeId,
                CustomerIdDocumentIntakeService.StrandedSummary::sharedWithOtherCustomers,
                (a, b) -> a || b));
    }

    static Classified classify(Map<String, Object> r, Map<Long, Boolean> shared) {
        long id = ((Number) r.get("id")).longValue();
        String ocrJson = str(r.get("ocr_json"));
        String ocrName = jsonText(ocrJson, "name");
        Long customerId = r.get("session_customer_id") instanceof Number n ? n.longValue() : null;
        String masterName = str(r.get("master_name"));
        LocalDateTime createdAt = time(r.get("created_at"));

        String nameVerdict = null;
        if (customerId != null) {
            // 受付で客が申告した氏名 → 預かりで確かめた氏名 → 証件の読み取り（UnattachedScanService と同じ順）
            String idName = firstNonBlank(declaredName(str(r.get("submitted_json"))), str(r.get("id_name")), ocrName);
            nameVerdict = UnattachedScanService.reason(masterName, idName, ((Number) r.get("same_name_others")).longValue());
        }
        LocalDateTime copyAt = time(r.get("copy_created_at"));
        boolean hasCopy = r.get("copy_id") != null;
        boolean hasSibling = r.get("sib_id") != null;
        String myKey = StrandedIntake.identityKey(str(r.get("doc_no")), ocrName, jsonText(ocrJson, "birthDate"));
        String sibOcr = str(r.get("sib_ocr_json"));
        String sibKey = hasSibling
                ? StrandedIntake.identityKey(str(r.get("sib_doc_no")), jsonText(sibOcr, "name"), jsonText(sibOcr, "birthDate"))
                : null;

        IntakeTriage.Facts facts = new IntakeTriage.Facts(
                Boolean.TRUE.equals(r.get("is_test")),
                Boolean.TRUE.equals(r.get("session_test")),
                str(r.get("session_status")),
                customerId,
                "DONE".equals(r.get("ocr_status")),
                customerId != null && CustomerCategoryResolver.isCorporate(
                        str(r.get("customer_kind")), masterName, str(r.get("invoice_registration"))),
                Boolean.TRUE.equals(shared.get(id)),
                Boolean.TRUE.equals(r.get("used_by_ledger")),
                Boolean.TRUE.equals(r.get("reviewed")),
                nameVerdict,
                hasCopy,
                hasCopy && copyAt != null && createdAt != null && !copyAt.isBefore(createdAt),
                Boolean.TRUE.equals(r.get("old_copy_kept")),
                str(r.get("plate_no")),
                hasSibling,
                hasSibling && IntakeTriage.sameIdentity(myKey, sibKey),
                Boolean.TRUE.equals(r.get("plate_has_customer")));
        Verdict verdict = IntakeTriage.classify(facts);
        TriageRow row = new TriageRow(id, str(r.get("plate_no")), str(r.get("side")), str(r.get("doc_type")),
                str(r.get("source")), str(r.get("created_by_name")), createdAt, ocrName == null ? "" : ocrName,
                verdict.reason(), customerId, masterName);
        return new Classified(row, verdict);
    }

    /* ══════════════ 夜の整理 ══════════════ */

    /**
     * @param attached  受付の客へ挂けた件数
     * @param discarded 撮り直しの捨て札を消した件数
     * @param purged    保存期間が過ぎて消した件数
     * @param failed    試したが落ちた件数（理由はログにクラス名まで）
     * @param skipped   挂ける直前に取り直したら状況が変わっていたので見送った件数（客に新しい写しが入った等）
     */
    public record SweepResult(boolean dryRun, int attached, int discarded, int purged, int failed, int skipped) {}

    /**
     * 1 回ぶんの整理。<b>1 件ずつ独立</b>に試す（1 件の 409 で残りを巻き戻さない —— handOverStranded と同じ）。
     *
     * @param dryRun true なら何も書かず「やったら何件か」だけ返す
     */
    public SweepResult sweep(boolean dryRun, CurrentActor actor) {
        LocalDateTime now = LocalDateTime.now(JST);
        int attached = 0, discarded = 0, purged = 0, failed = 0, skipped = 0;
        for (Classified c : classifyAll()) {
            Action action = actionFor(c, now);
            if (action == Action.NONE) continue;
            if (dryRun) {
                switch (action) {
                    case ATTACH -> attached++;
                    case DISCARD -> discarded++;
                    case PURGE -> purged++;
                    default -> { }
                }
                continue;
            }
            long id = c.row().id();
            try {
                switch (action) {
                    case ATTACH -> {
                        if (attachIfStillAuto(c, actor)) attached++;
                        else skipped++;
                    }
                    case DISCARD -> { intakes.delete(id, actor); discarded++; }
                    case PURGE -> { intakes.delete(id, actor); purged++; }
                    default -> { }
                }
            } catch (RuntimeException e) {
                failed++;
                // ⚠️ 理由はクラス名まで。本文には顧客名・住所が混ざり得る
                log.warn("id-document intake sweep skipped intake={} action={} reason={}",
                        id, action, e.getClass().getSimpleName());
            }
        }
        return new SweepResult(dryRun, attached, discarded, purged, failed, skipped);
    }

    /**
     * 🔴 振り分けは一括の最初に済ませるので、挂けるまでの間に操作員が同じ客へ新しい写しを入れ得る。
     * {@link CustomerIdDocumentIntakeService#attach} は同じ面を {@code ON CONFLICT} で<b>置き換える</b>ので、
     * 古い判断のまま挂けると入ったばかりの写しを預かりで潰す（直接の登録なら画像はどこにも残らない）。
     * だから<b>書く取引の中で</b>客の同じ面の写しを握り（アップロードの上書きと直列にする）、この 1 件を取り直して
     * 同じ判断のときだけ挂ける。変わっていたら何もしない（次の夜か人が見る）。
     */
    public boolean attachIfStillAuto(Classified c, CurrentActor actor) {
        Long customerId = c.row().sessionCustomerId();
        if (customerId == null) return false;
        Map<Long, Boolean> shared = sharedMap();
        int window = IntakeTriage.RESCAN_WINDOW_MINUTES;
        return Boolean.TRUE.equals(tx.execute(st -> {
            jdbc.queryForList("SELECT id FROM customer_id_documents WHERE customer_id = ? AND side = ? "
                    + "AND contact_id IS NULL FOR UPDATE", customerId, c.row().side());
            List<Map<String, Object>> fresh = jdbc.queryForList(FACTS_ONE, window, window, c.row().id());
            if (fresh.size() != 1) return false;
            Classified again = classify(fresh.get(0), shared);
            if (!again.verdict().equals(c.verdict())
                    || !Objects.equals(again.row().sessionCustomerId(), customerId)) return false;
            intakes.attach(customerId, null, c.row().id(), actor);
            return true;
        }));
    }

    enum Action { NONE, ATTACH, DISCARD, PURGE }

    /** 振り分けから、今夜やってよいことを決める。<b>時刻の門はここだけ</b> */
    static Action actionFor(Classified c, LocalDateTime now) {
        LocalDateTime at = c.row().createdAt();
        return switch (c.verdict().bucket()) {
            case AUTO_ATTACH -> c.row().sessionCustomerId() == null ? Action.NONE : Action.ATTACH;
            // 撮り直しの最中に消さない
            case RESCAN_DISCARD -> at != null && at.isBefore(now.minusMinutes(IntakeTriage.RESCAN_WINDOW_MINUTES))
                    ? Action.DISCARD : Action.NONE;
            // 伝票が指している写しは伝票の側の保存に従う。ここでは消さない
            case DORMANT -> !IntakeTriage.KEPT_BY_LEDGER.equals(c.verdict().reason())
                    && at != null && at.isBefore(now.minusYears(CustomerService.ID_DOCUMENT_RETENTION_YEARS))
                    ? Action.PURGE : Action.NONE;
            default -> Action.NONE;
        };
    }

    @Scheduled(cron = "${app.id-document.intake.sweep.cron:0 40 3 * * *}", zone = "Asia/Tokyo")
    public void nightly() {
        if (!sweepEnabled) return;
        try {
            SweepResult r = sweep(false, SWEEP_ACTOR);
            if (r.attached() + r.discarded() + r.purged() + r.failed() > 0) {
                log.info("預かりの写しを整理しました: 挂け {} 件・撮り直し {} 件・保存期間切れ {} 件・失敗 {} 件",
                        r.attached(), r.discarded(), r.purged(), r.failed());
            }
        } catch (Exception e) {
            // 整理の失敗でスケジューラを落とさない
            log.warn("預かりの写しの整理に失敗しました: {}", e.getClass().getSimpleName());
        }
    }

    /* ══════════════ 小道具 ══════════════ */

    private static String str(Object v) {
        return v == null ? null : String.valueOf(v);
    }

    private static LocalDateTime time(Object v) {
        if (v instanceof Timestamp ts) return ts.toLocalDateTime();
        if (v instanceof LocalDateTime t) return t;
        return null;
    }

    private static String firstNonBlank(String... values) {
        for (String v : values) if (v != null && !v.isBlank()) return v;
        return null;
    }

    /** 壊れた JSON で落ちない（落ちると一覧が丸ごと出ず「0 件」に見える） */
    static String jsonText(String json, String field) {
        JsonNode node = readTree(json);
        if (node == null) return null;
        JsonNode v = node.get(field);
        return v == null || v.isNull() ? null : v.asText();
    }

    static String declaredName(String submittedJson) {
        JsonNode node = readTree(submittedJson);
        if (node == null) return null;
        JsonNode declared = node.get("declared");
        if (declared == null) return null;
        JsonNode name = declared.get("name");
        return name == null || name.isNull() ? null : name.asText();
    }

    private static JsonNode readTree(String json) {
        if (json == null || json.isBlank()) return null;
        try {
            return JSON.readTree(json);
        } catch (Exception e) {
            return null;
        }
    }
}
