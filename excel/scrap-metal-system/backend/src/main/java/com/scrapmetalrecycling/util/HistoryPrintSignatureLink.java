package com.scrapmetalrecycling.util;

import java.util.List;
import java.util.UUID;

/**
 * 取引履歴から印刷する直前に「OCR で署名済みなのに伝票へ結ばれていない受付」を探して結ぶかの判断（純関数）。
 *
 * <p>背景（2026-11-08 大王・問答卡）: 客が iPad で署名したのに伝票へ結ばれず、履歴から刷ると署名欄が空になる。
 * 履歴の印刷の前に自動で結んでから刷る。</p>
 *
 * <p>🔴 <b>大王 2026-11-10 問答卡「A」</b>（裁定 252〔仮番〕）: 「同じ客＋同じ車号＋同じ日＋署名済みでまだ結ばれていない」
 * 受付が<b>ちょうど 1 件</b>のときだけ自動で結ぶ。0 件は結ばずに刷る。2 件以上は結ばない（操作員に選ばせる B・
 * OCR へ渡す前に保存した伝票だけの C は採らなかった）。件数は「署名済みで未結び付け」の受付で数える ——
 * 対象外の受付（別来店者・取引資料・認人未決・証件の人と不一致）も 1 件に数え、残りが 1 件でも結ばない。
 * 結んだ後は重签できない（裁定 58）ので、迷ったら結ばない。</p>
 */
public final class HistoryPrintSignatureLink {

    private HistoryPrintSignatureLink() {}

    /** 伝票が無い */
    public static final String NO_SLIP = "NO_SLIP";
    /** 作廃済み */
    public static final String VOIDED = "VOIDED";
    /** 強制印刷（署名なし）で刷った伝票 */
    public static final String FORCED_PRINT = "FORCED_PRINT";
    /** 既に署名が結ばれている */
    public static final String ALREADY_LINKED = "ALREADY_LINKED";
    /** 署名済みで未結び付けの受付が 0 件 */
    public static final String NO_CANDIDATE = "NO_CANDIDATE";
    /** 1 件あるが対象外（元の操作員・元のタブでしか結べない／認人が済んでいない） */
    public static final String EXCLUDED = "EXCLUDED";
    /** 2 件以上 */
    public static final String AMBIGUOUS = "AMBIGUOUS";

    /** 伝票側の事実。 */
    public record SlipFacts(Long slipId, boolean voided, boolean forcedPrint, boolean alreadyLinked) {}

    /** 受付（署名）側の事実。 */
    public record Candidate(
            UUID sessionId,
            boolean hasSignature,
            boolean cancelled,
            boolean saleMode,
            boolean separateVisitor,
            boolean transactionProfile,
            boolean identityDecided,
            boolean identityMismatch,
            boolean alreadyLinkedToOtherSlip) {}

    public enum Outcome { LINK, SKIP }

    /**
     * 判断の結果。SKIP の理由は画面の一行に使う。
     *
     * @param signedCount 署名済みで未結び付けの受付の件数（{@link #AMBIGUOUS} のとき画面の「N 回」）
     */
    public record Decision(Outcome outcome, UUID sessionId, String skipReason, int signedCount) {
        static Decision skip(String reason, int signedCount) { return new Decision(Outcome.SKIP, null, reason, signedCount); }
        static Decision link(UUID id) { return new Decision(Outcome.LINK, id, null, 1); }
    }

    /** 伝票側で結ぶ前に止める理由。止めないなら null。 */
    public static String slipSkipReason(SlipFacts slip) {
        if (slip == null || slip.slipId() == null) return NO_SLIP;
        if (slip.voided()) return VOIDED;
        if (slip.forcedPrint()) return FORCED_PRINT;
        if (slip.alreadyLinked()) return ALREADY_LINKED;
        return null;
    }

    /** 「署名済みでまだ結ばれていない」受付か（件数に数える母集団）。取消・売りの受付は結べないので数えない。 */
    public static boolean signedUnlinked(Candidate c) {
        return c != null
                && c.sessionId() != null
                && c.hasSignature()
                && !c.cancelled()
                && !c.saleMode()
                && !c.alreadyLinkedToOtherSlip();
    }

    /** 自動で結んでよい受付か。別来店者・取引資料は元の操作員・元のタブだけ、認人未決・不一致は従来どおり止める。 */
    public static boolean eligible(Candidate c) {
        return signedUnlinked(c)
                && !c.separateVisitor()
                && !c.transactionProfile()
                && c.identityDecided()
                && !c.identityMismatch();
    }

    public static Decision decide(SlipFacts slip, List<Candidate> candidates) {
        String stop = slipSkipReason(slip);
        if (stop != null) return Decision.skip(stop, 0);
        List<Candidate> signed = candidates == null ? List.of()
                : candidates.stream().filter(HistoryPrintSignatureLink::signedUnlinked).toList();
        if (signed.isEmpty()) return Decision.skip(NO_CANDIDATE, 0);
        if (signed.size() > 1) return Decision.skip(AMBIGUOUS, signed.size());
        Candidate only = signed.get(0);
        return eligible(only) ? Decision.link(only.sessionId()) : Decision.skip(EXCLUDED, 1);
    }
}
