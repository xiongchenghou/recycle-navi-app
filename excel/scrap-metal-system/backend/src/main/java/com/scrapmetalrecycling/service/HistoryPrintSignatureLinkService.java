package com.scrapmetalrecycling.service;

import com.scrapmetalrecycling.util.HistoryPrintSignatureLink;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Candidate;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Decision;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.Outcome;
import com.scrapmetalrecycling.util.HistoryPrintSignatureLink.SlipFacts;
import lombok.extern.slf4j.Slf4j;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * 取引履歴から刷る直前に、OCR で署名済みなのに伝票へ結ばれていない受付を探して結ぶ（裁定 252〔仮番〕）。
 *
 * <p>🔴 <b>大王 2026-11-10 問答卡「A」</b>: 「同じ客＋同じ車号＋同じ日＋署名済みでまだ結ばれていない」受付が
 * <b>ちょうど 1 件</b>のときだけ結ぶ。0 件・2 件以上は結ばずに刷る（画面に一行）。判断は
 * {@link HistoryPrintSignatureLink}（純関数）、ここは事実を集めて結ぶだけ。</p>
 *
 * <p>🔴 <b>印刷を止めない</b>（宁可错也不能挡营业）: 何が起きても例外を外へ出さず、結べなかった理由を返す。
 * 結ぶ処理は 1 つの取引で、途中で断られたら受け取り（collect）ごと巻き戻る。</p>
 *
 * <p>結ぶ門は開単頁と同じ {@link CounterSessionService#attachSlip}（待認・別人・別来店者・束の別客）を通す ——
 * ここで門を作り直さない。束（続き伝票）は、まだ結ばれていない枚をまとめて同じ受付へ結ぶ。</p>
 *
 * <p>⚠️ 既知の限界: 受付に客が掛かっていない（{@code customer_id} が NULL の新客）受付は「同じ客」と言えないので
 * 候補にならない。期限切れで受け取っていない受付は {@code collect} が断るので結べない（{@link #REFUSED}）。</p>
 */
@Slf4j
@Service
public class HistoryPrintSignatureLinkService {

    /** 結んだ */
    public static final String LINKED = "LINKED";
    /** 販売伝票（署名は明細確認の側にあり、この口の対象外） */
    public static final String SALE = "SALE";
    /** 結ぶ途中で既存の門に断られた・失敗した */
    public static final String REFUSED = "REFUSED";

    private final JdbcTemplate jdbc;
    private final CounterSessionService sessions;
    private final CounterSignatureService signatures;
    private final SlipContinuationService continuation;
    private final TransactionTemplate tx;

    public HistoryPrintSignatureLinkService(JdbcTemplate jdbc, CounterSessionService sessions,
                                            CounterSignatureService signatures, SlipContinuationService continuation,
                                            PlatformTransactionManager transactionManager) {
        this.jdbc = jdbc;
        this.sessions = sessions;
        this.signatures = signatures;
        this.continuation = continuation;
        this.tx = new TransactionTemplate(transactionManager);
    }

    /**
     * @param reason  {@link #LINKED} か、結ばなかった理由（{@link HistoryPrintSignatureLink} の定数・{@link #SALE}・{@link #REFUSED}）
     * @param count   署名済みで未結び付けの受付の件数（AMBIGUOUS のとき画面の「N 回」）
     * @param slipIds 結んだ伝票（束なら複数）
     */
    public record Result(boolean linked, String reason, int count, UUID sessionId, List<Long> slipIds) {
        static Result skip(String reason, int count) { return new Result(false, reason, count, null, List.of()); }
    }

    /** 刷る前に呼ぶ。🔴 投げない。 */
    public Result linkBeforePrint(Long slipId) {
        if (slipId == null) return Result.skip(HistoryPrintSignatureLink.NO_SLIP, 0);
        try {
            Result result = tx.execute(status -> inTransaction(slipId));
            return result == null ? Result.skip(REFUSED, 0) : result;
        } catch (RuntimeException e) {
            // 受付側の失敗はクラス名だけ（本文に客の資料が載り得る）
            log.warn("history-print signature link refused: slip={} cause={}", slipId, e.getClass().getSimpleName());
            return Result.skip(REFUSED, 0);
        }
    }

    private Result inTransaction(Long slipId) {
        Map<String, Object> head = slipHead(slipId);
        if (head == null) return Result.skip(HistoryPrintSignatureLink.NO_SLIP, 0);
        if (!"PURCHASE".equals(head.get("slip_type"))) return Result.skip(SALE, 0);
        String early = HistoryPrintSignatureLink.slipSkipReason(facts(slipId, head));
        if (early != null) return Result.skip(early, 0);
        Long customerId = number(head.get("customer_id"));
        String plate = (String) head.get("plate_no");
        if (customerId == null || plate == null || plate.isBlank())
            return Result.skip(HistoryPrintSignatureLink.NO_CANDIDATE, 0);

        // 錠の順は開単頁の結び付けと同じ「顧客 → 伝票 → 受付」
        List<Long> groupIds = continuation.groupOf(slipId).slips().stream()
                .map(SlipContinuationService.GroupSlip::id).sorted().toList();
        CounterSessionService.lockCustomerRows(jdbc, customerId);
        for (Long id : groupIds) jdbc.queryForList("SELECT id FROM slips WHERE id = ? FOR UPDATE", id);
        CounterSessionService.requireLockedSlipCustomer(jdbc, slipId, customerId);
        head = slipHead(slipId);
        if (head == null) return Result.skip(HistoryPrintSignatureLink.NO_SLIP, 0);
        SlipFacts slip = facts(slipId, head);
        early = HistoryPrintSignatureLink.slipSkipReason(slip);
        if (early != null) return Result.skip(early, 0);

        LocalDate day = ((java.sql.Timestamp) head.get("transaction_date")).toLocalDateTime().toLocalDate();
        boolean test = Boolean.TRUE.equals(head.get("is_test"));
        List<Map<String, Object>> rows = jdbc.queryForList("""
                SELECT s.id, s.status, s.display_json, s.identity_resolution, s.customer_id, s.intake_id,
                       s.reception_mode, s.slip_id, s.collected_at
                FROM counter_sessions s
                JOIN counter_signatures g ON g.session_id = s.id
                WHERE s.customer_id = ? AND s.plate_no = ?
                  AND g.captured_at >= ? AND g.captured_at < ?
                  AND COALESCE(s.test_mode, FALSE) = ?
                ORDER BY g.captured_at, s.id
                """, customerId, plate, day.atStartOfDay(), day.plusDays(1).atStartOfDay(), test);
        Set<Long> group = new HashSet<>(groupIds);
        List<Candidate> candidates = new ArrayList<>(rows.size());
        for (Map<String, Object> row : rows) candidates.add(candidate(row, group));
        // 不一致の判定は受付の行を押さえるので、件数が決まってから 1 件にだけ掛ける
        List<Candidate> signed = candidates.stream().filter(HistoryPrintSignatureLink::signedUnlinked).toList();
        if (signed.size() == 1 && HistoryPrintSignatureLink.eligible(signed.getFirst())) {
            UUID only = signed.getFirst().sessionId();
            if (identityMismatch(only, customerId)) candidates = candidates.stream()
                    .map(c -> only.equals(c.sessionId()) ? withMismatch(c) : c).toList();
        }
        Decision decision = HistoryPrintSignatureLink.decide(slip, candidates);
        if (decision.outcome() != Outcome.LINK) return Result.skip(decision.skipReason(), decision.signedCount());

        UUID sessionId = decision.sessionId();
        boolean collected = rows.stream().anyMatch(r -> sessionId.equals(r.get("id")) && r.get("collected_at") != null);
        if (!collected) sessions.collect(sessionId);
        List<Long> linked = new ArrayList<>();
        for (Long id : groupIds) {
            // 束の他の枚も 1 枚ずつ伝票側の除外（作廃・強制印刷・結び付け済み）を見る —— 入口の 1 枚だけで決めない
            if (!id.equals(slipId)) {
                Map<String, Object> member = slipHead(id);
                if (member == null || HistoryPrintSignatureLink.slipSkipReason(facts(id, member)) != null) continue;
            }
            sessions.attachSlip(sessionId, id);
            signatures.attachToSlip(sessionId, id);
            linked.add(id);
        }
        log.info("history-print signature linked: slip={} session={} slips={}", slipId, sessionId, linked.size());
        return new Result(true, LINKED, 1, sessionId, List.copyOf(linked));
    }

    private Map<String, Object> slipHead(Long slipId) {
        List<Map<String, Object>> rows = jdbc.queryForList(
                "SELECT id, customer_id, plate_no, transaction_date, slip_type, is_test, "
                        + "status = 'VOID' AS voided FROM slips WHERE id = ?", slipId);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private SlipFacts facts(Long slipId, Map<String, Object> head) {
        return new SlipFacts(slipId, Boolean.TRUE.equals(head.get("voided")),
                CounterTransactionProfileService.isForcedPrint(jdbc, slipId),
                sessions.sessionForSlip(slipId).isPresent());
    }

    private Candidate candidate(Map<String, Object> row, Set<Long> group) {
        UUID id = (UUID) row.get("id");
        Set<Long> linkedSlips = new HashSet<>(jdbc.queryForList(
                "SELECT slip_id FROM counter_session_slips WHERE session_id = ?", Long.class, id));
        Long first = number(row.get("slip_id"));
        if (first != null) linkedSlips.add(first);
        boolean elsewhere = linkedSlips.stream().anyMatch(s -> !group.contains(s));
        Object display = row.get("display_json");
        return new Candidate(id, true,
                "CANCELLED".equals(row.get("status")),
                CounterSessionService.saleDisplay(display == null ? null : display.toString()),
                CounterSeparateVisitorService.separate(row),
                CounterTransactionProfileService.applies(row),
                !CounterPendingIdentityService.pending(row),
                false,
                elsewhere);
    }

    /** 証件で確かめた人と伝票の客が違うか。判断は {@link CounterSessionService#verifiedOtherPerson} の 1 本。 */
    private boolean identityMismatch(UUID sessionId, Long customerId) {
        try {
            return CounterSessionService.verifiedOtherPerson(jdbc, sessionId, customerId) != null;
        } catch (CustomerIdDocumentService.IdDocumentException e) {
            return true;
        }
    }

    private static Candidate withMismatch(Candidate c) {
        return new Candidate(c.sessionId(), c.hasSignature(), c.cancelled(), c.saleMode(), c.separateVisitor(),
                c.transactionProfile(), c.identityDecided(), true, c.alreadyLinkedToOtherSlip());
    }

    private static Long number(Object value) {
        return value instanceof Number n ? n.longValue() : null;
    }
}
