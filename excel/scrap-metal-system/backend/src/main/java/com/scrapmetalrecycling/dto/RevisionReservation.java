package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;

/**
 * revision の予約（契約 PPS-DEC-007 の 2 段階払い出し）。
 *
 * <p>第 1 段は<b>独立した短い事務</b>で counter を行ロックし、番号を確定して
 * {@code RESERVED} を COMMIT する。だから主事務が落ちても番号は戻らない ——
 * これは仕様であって不具合ではない。「同じ事務でロールバックした番号」を
 * 欠番と呼んではいけない、という契約の但し書きは、この順序でしか守れない。</p>
 */
public record RevisionReservation(
        String id,
        long revision,
        String status,
        String commandId,
        String previewId,
        String candidateId,
        long baseRevision,
        String baseChecksum,
        long publisherEpoch,
        Long actorOperatorId,
        String actorLoginCode,
        String publicationId,
        String abandonReason,
        OffsetDateTime reservedAt,
        OffsetDateTime resolvedAt) {

    public static final String RESERVED = "RESERVED";
    public static final String CONSUMED = "CONSUMED";
    public static final String ABANDONED = "ABANDONED";

    public boolean isReserved() {
        return RESERVED.equals(status);
    }

    public boolean isConsumed() {
        return CONSUMED.equals(status);
    }

    public boolean isAbandoned() {
        return ABANDONED.equals(status);
    }
}
