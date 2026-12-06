package com.scrapmetalrecycling.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.scrapmetalrecycling.dto.CurrentActor;
import com.scrapmetalrecycling.config.ForbiddenOperationException;
import com.scrapmetalrecycling.config.ResourceNotFoundException;
import com.scrapmetalrecycling.util.CounterDocumentMatch;
import com.scrapmetalrecycling.util.CustomerCategoryResolver;
import com.scrapmetalrecycling.util.IdDocumentOcrJson;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 拆単 B2-3「同じ方でした」「元へ戻す」の受付（規格第三節 12・20・23 条・草稿 Lj99Wc・大王 11-04 問答卡）。
 *
 * <ul>
 *   <li>2 人目の証明書が 1 人目と同じ人か判定する。認人と同じ口径（{@link CounterDocumentMatch}）・認められなければ別の方。</li>
 *   <li>明細が変わるので 1 人目の署名は使えない。署名は控えへ移し（{@link CounterSignatureRevision}）、
 *       1 人目の受付を開き直して署名の段から続ける（資料はもう一度入れてもらわない）。</li>
 *   <li>🔴 2 人目の受付の取消と 1 人目の開き直しは同じ取引。印刷済みで開き直せないときに 2 人目を巻き添えで止めない。</li>
 * </ul>
 */
@Slf4j
@Service
public class CounterSplitRelayService {
    /** display の印（サーバだけが書く）: 'same' 同じ方でした／'return' 元へ戻した */
    public static final String RESIGN_KEY = "splitResign";
    /** display の印（サーバだけが書く）: 客が「違います（別の方です）」を押した時刻。PC へ知らせるだけ（⑨） */
    public static final String NOT_SAME_KEY = "splitNotSameAt";
    static final String REASON = "SPLIT_CHANGED";
    private static final Set<String> KINDS = Set.of("same", "return");
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;

    public CounterSplitRelayService(JdbcTemplate jdbc, CounterSessionService sessions) {
        this.jdbc = jdbc;
        this.sessions = sessions;
    }

    /** ready=false は証明書をまだ読み終えていない（PC は少し後で聞き直す）。理由も氏名も返さない */
    public record SamePerson(boolean ready, boolean same) {}

    private record Identity(CounterDocumentMatch.Probe probe, String name) {}

    @Transactional(readOnly = true)
    public SamePerson samePerson(UUID firstId, UUID secondId, CurrentActor actor) {
        Map<String, Object> first = owned(firstId, actor, false);
        Map<String, Object> second = owned(secondId, actor, false);
        if (!isPurchase(first) || !isPurchase(second) || isCorporate(first) || isCorporate(second))
            return new SamePerson(true, false);
        // 🔴 同じ取引先でも来た人が同じとは限らない（別の来店者は取引先を残したまま記録する）。証明書だけで決める（仕様 20）
        Long intake = number(second.get("intake_id"));
        if (intake == null) return new SamePerson(false, false);
        var read = jdbc.queryForList("SELECT ocr_status,ocr_json FROM customer_id_document_intake WHERE id=?", intake);
        if (read.isEmpty()) return new SamePerson(true, false);
        if ("PENDING".equals(read.getFirst().get("ocr_status"))) return new SamePerson(false, false);
        if (!"DONE".equals(read.getFirst().get("ocr_status"))) return new SamePerson(true, false);
        CounterDocumentMatch.Probe probe = IdDocumentOcrJson.probe(read.getFirst().get("ocr_json"), null);
        Identity stored = firstIdentity(first);
        if (stored == null) return new SamePerson(true, false);
        CounterDocumentMatch.Probe other = stored.probe();
        // 生年月日は呼ぶ側が比べる約束（match の javadoc）。無い・違うなら別の方。同じ種類で番号が違えば match が断る
        boolean same = other.birthDate() != null && other.birthDate().equals(probe.birthDate())
                && CounterDocumentMatch.match(probe, new CounterDocumentMatch.Stored(stored.name(), other.address(), other.docNo(), other.docType())).isPresent();
        return new SamePerson(true, same);
    }

    /** 1 人目の証明書。読み取っていれば今回の分、免除された老客は保管している写し */
    private Identity firstIdentity(Map<String, Object> first) {
        Long intake = number(first.get("intake_id"));
        if (intake != null) {
            var rows = jdbc.queryForList("SELECT ocr_json FROM customer_id_document_intake WHERE id=? AND ocr_status='DONE'", intake);
            if (!rows.isEmpty()) {
                Object ocr = rows.getFirst().get("ocr_json");
                return new Identity(IdDocumentOcrJson.probe(ocr, null), IdDocumentOcrJson.read(ocr).name());
            }
        }
        Long customer = number(first.get("customer_id"));
        if (customer == null) return null;
        var docs = jdbc.queryForList("SELECT id_name,id_address,id_birth_date,doc_no,doc_type FROM customer_id_documents "
                + "WHERE customer_id=? AND side='FRONT' AND contact_id IS NULL ORDER BY id DESC LIMIT 1", customer);
        if (docs.isEmpty()) return null;
        var doc = docs.getFirst();
        Object birth = doc.get("id_birth_date");
        LocalDate birthDate = birth instanceof java.sql.Date d ? d.toLocalDate() : birth instanceof LocalDate l ? l : null;
        String name = (String) doc.get("id_name");
        return new Identity(new CounterDocumentMatch.Probe(name == null ? List.of() : List.of(name), birthDate,
                (String) doc.get("id_address"), (String) doc.get("doc_no"), (String) doc.get("doc_type")), name);
    }

    /**
     * 1 人目の受付を開き直し、署名の段から続ける。前の署名は控えへ移す。
     *
     * @param cancelSessionId 走っている 2 人目の受付（無ければ null）。端末の生きた受付は 1 つなので先に取り消す
     * @throws IllegalStateException 印刷済み・開き直せない（PC は今までの出口へ戻る）
     */
    @Transactional
    public void reopenForResign(UUID firstId, UUID cancelSessionId, String kind, CurrentActor actor) {
        if (!KINDS.contains(kind == null ? "" : kind)) throw new IllegalArgumentException("受付の操作を確認してください");
        owned(firstId, actor, false);
        // 🔴 伝票 → 受付の順で握る（attachSlip・保存と同じ）。受付を先に握ると循環待ちになる
        boundSlips(firstId).forEach(id -> jdbc.queryForList("SELECT id FROM slips WHERE id=? FOR UPDATE", id));
        Map<String, Object> row = owned(firstId, actor, true);
        if (!isPurchase(row)) throw new IllegalStateException("この受付は開き直せません");
        Object status = row.get("status");
        if (!"COMPLETED".equals(status) && !"IN_PROGRESS".equals(status)) throw new IllegalStateException("この受付は開き直せません");
        releaseUnprintedSlips(row);
        if (cancelSessionId != null) {
            Map<String, Object> other = owned(cancelSessionId, actor, true);
            if (List.of("PENDING", "IN_PROGRESS", "SUSPENDED").contains(String.valueOf(other.get("status"))))
                sessions.cancel(cancelSessionId, "SPLIT_" + kind.toUpperCase(java.util.Locale.ROOT));
        }
        LocalDateTime now = LocalDateTime.now(JST);
        // 先に開く: 完了のまま署名の時刻を消すと表の制約（完了には中身が要る）に当たる
        try {
            jdbc.update("UPDATE counter_sessions SET status='IN_PROGRESS',details_confirmed_at=NULL,expires_at=?,updated_at=? WHERE id=?",
                    sessions.nextExpiry(now), now, firstId);
        } catch (org.springframework.dao.DataIntegrityViolationException e) {
            throw new IllegalStateException("iPad は次のお客様の受付中です。そちらが終わってから、もう一度押してください");
        }
        CounterDetailConfirmations.invalidate(jdbc, firstId, now);
        CounterSignatureRevision.voidForEdit(jdbc, row, false, REASON);
        ObjectNode display = CounterSignedSource.object(row.get("display_json"));
        display.remove("splitTurn");
        display.remove(NOT_SAME_KEY);
        display.put(RESIGN_KEY, kind);
        // 🔴 まとめ直す前の明細のまま署名させない。版を消すと PC はすぐ送り直し、届くまで iPad と署名の口が待つ
        display.remove("detailsRev");
        display.remove("detailsTotalYen");
        if (display.get(CounterSessionService.DETAILS_SYNC) instanceof ObjectNode sync) { sync.remove("rev"); sync.remove("total"); }
        jdbc.update("UPDATE counter_sessions SET step='SIGNATURE',display_json=?,updated_at=? WHERE id=?", display.toString(), now, firstId);
        sessions.wakeWaitersAfterCommit();
        log.info("counter split resign reopened id={} kind={} by={}", firstId, kind, actor.loginCode());
    }

    /** この受付に結ばれている伝票（1 枚目は受付の slip_id・続きは束の表・署名の行）。順は握る順を揃えるため */
    private List<Long> boundSlips(UUID sessionId) {
        return jdbc.queryForList("SELECT slip_id FROM counter_sessions WHERE id=? AND slip_id IS NOT NULL "
                + "UNION SELECT slip_id FROM counter_session_slips WHERE session_id=? "
                + "UNION SELECT slip_id FROM counter_signatures WHERE session_id=? AND slip_id IS NOT NULL "
                + "ORDER BY 1", Long.class, sessionId, sessionId, sessionId);
    }

    /**
     * 保存しただけの伝票から受付を解く（保存した後でも印刷前なら元へ戻せる・大王「先不挡，后补能合回」）。
     * 署名は伝票に結ばれた時点で「もう動かせない」扱いになるが、紙が出ていなければ署名し直しで足りる。
     * 解いた受付はタブの一覧へ戻り、署名し直して次の保存でまた結ばれる。
     * 🔴 紙が出ていれば断る：状態に加えて印刷の控えも見る（状態は後から書き換えられる）。1 枚でも出ていれば何も解かない。
     */
    private void releaseUnprintedSlips(Map<String, Object> row) {
        UUID id = (UUID) row.get("id");
        List<Long> slips = boundSlips(id);
        for (Long slip : slips) {
            if (Boolean.TRUE.equals(jdbc.queryForObject(
                    "SELECT EXISTS(SELECT 1 FROM slips WHERE id=? AND " + com.scrapmetalrecycling.mapper.SlipMapper.PAPER_OUT + ")", Boolean.class, slip)))
                throw new IllegalStateException(CounterSignatureRevision.PRINTED_MESSAGE);
        }
        if (slips.isEmpty()) return;
        jdbc.update("DELETE FROM counter_session_slips WHERE session_id=?", id);
        jdbc.update("UPDATE counter_signatures SET slip_id=NULL WHERE session_id=?", id);
        jdbc.update("UPDATE counter_sessions SET slip_id=NULL WHERE id=?", id);
        row.put("slip_id", null);
        log.info("counter split resign released unprinted slips id={} slips={}", id, slips);
    }

    /** 開き直した受付は、まとめ直した明細が届くまで署名を受けない（署名の口の最後の守り） */
    static void requireResignDetails(JdbcTemplate jdbc, UUID sessionId) {
        var rows = jdbc.queryForList("SELECT display_json FROM counter_sessions WHERE id=?", sessionId);
        if (rows.isEmpty()) return;
        JsonNode display = CounterSignedSource.object(rows.getFirst().get("display_json"));
        if (display.hasNonNull(RESIGN_KEY) && !display.hasNonNull("detailsRev"))
            throw new IllegalStateException("明細が更新されています。新しい明細を見て確認してください");
    }

    private Map<String, Object> owned(UUID sessionId, CurrentActor actor, boolean lock) {
        if (actor == null || actor.operatorId() == null)
            throw new ForbiddenOperationException("受付を操作する担当者を確認できませんでした");
        var rows = jdbc.queryForList("SELECT * FROM counter_sessions WHERE id=?" + (lock ? " FOR UPDATE" : ""), sessionId);
        if (rows.isEmpty()) throw new ResourceNotFoundException("受付が見つかりません");
        Long owner = number(rows.getFirst().get("operator_id"));
        if (!actor.isAdmin() && (owner == null || actor.operatorId().longValue() != owner))
            throw new ForbiddenOperationException("他の操作員の受付です。担当者または管理者に確認してください");
        return rows.getFirst();
    }

    /** 販売・法人の速い受付は対象外（どちらも拆単の接力に入らない） */
    private boolean isPurchase(Map<String, Object> row) {
        JsonNode display = CounterSignedSource.object(row.get("display_json"));
        return !"SALE".equals(display.path("mode").asText()) && !"CORPORATE_QUICK".equals(row.get("reception_mode"));
    }

    /** 会社の名義は同じ運転手でも併せない（⑦） */
    private boolean isCorporate(Map<String, Object> row) {
        Long customer = number(row.get("customer_id"));
        if (customer == null) return false;
        var heads = jdbc.queryForList("SELECT name,customer_kind,invoice_registration FROM customers WHERE id=?", customer);
        return !heads.isEmpty() && CustomerCategoryResolver.isCorporate((String) heads.getFirst().get("customer_kind"),
                (String) heads.getFirst().get("name"), (String) heads.getFirst().get("invoice_registration"));
    }

    private static Long number(Object value) {
        return value instanceof Number n ? n.longValue() : null;
    }
}
