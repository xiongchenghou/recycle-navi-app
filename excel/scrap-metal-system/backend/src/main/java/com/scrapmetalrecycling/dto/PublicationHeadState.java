package com.scrapmetalrecycling.dto;

import java.util.Set;

/**
 * 正式 publication の single-flight ヘッド（契約 PPS-DEC-007）。
 *
 * <p>未終結の正式事象が 1 つでもあれば、候補と差異は<b>読めるが</b>、
 * 提出可能な previewId は発行できないし confirm も受け付けない。</p>
 *
 * @param currentEventId  今この瞬間ヘッドが指している event（無ければ null）
 * @param currentStatus   その状態
 * @param currentRevision その revision
 */
public record PublicationHeadState(String currentEventId, String currentStatus, Long currentRevision) {

    /**
     * ヘッドを占有し続ける状態。契約が明示的に列挙しているもの。
     *
     * <p>{@code DELIVERY_FAILED} と {@code DEAD_LETTER} も<b>解放しない</b> ——
     * 同じ event でまだ再送し得るし、人手で終結させる必要があるため。</p>
     */
    public static final Set<String> BLOCKING = Set.of(
            "RESERVED",
            "APPROVED",
            "DELIVERY_PENDING",
            "RECEIPT_ACCEPTED",
            "DELIVERY_FAILED",
            "DEAD_LETTER",
            "RECONCILIATION_REQUIRED");

    /** 次に進んでよい終結状態。DELIVERED か、人手で終結させた ABANDONED / CANCELLED だけ */
    public static final Set<String> TERMINAL = Set.of("DELIVERED", "ABANDONED", "CANCELLED");

    public boolean isBusy() {
        return currentStatus != null && BLOCKING.contains(currentStatus);
    }

    public boolean isFree() {
        return currentStatus == null || TERMINAL.contains(currentStatus);
    }

    public static PublicationHeadState empty() {
        return new PublicationHeadState(null, null, null);
    }
}
