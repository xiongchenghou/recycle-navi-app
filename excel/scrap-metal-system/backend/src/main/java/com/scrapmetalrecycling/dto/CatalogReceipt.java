package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;

/**
 * 官网からの正式 publication 回執（{@code receipt-v2.schema.json}）。
 *
 * <p><b>HTTP 200 は成功ではない。</b> 契約 PPS-DEC-009 が
 * 「回執 schema・event・epoch・revision・checksum のすべてが検証できて初めて
 * {@code RECEIPT_ACCEPTED} にできる」と定めている。この型はその検証を通った後の姿。</p>
 *
 * <p>初回回執で<b>永久に安定</b>する項目（契約 canonicalization.md §6）:
 * {@code receiptId} / {@code eventId} / {@code candidateId} / {@code publisherEpoch} /
 * {@code receivedRevision} / {@code appliedRevision} / {@code appliedChecksum} /
 * {@code dataCommitStatus} / {@code publicProjection.jobId} / {@code firstReceivedAt}。
 * 再送で変わってよいのは {@code respondedAt}・current active・projection 状態・
 * {@code activation} だけ。</p>
 */
public record CatalogReceipt(
        String receiptId,
        String eventId,
        String candidateId,
        long publisherEpoch,
        long receivedRevision,
        long appliedRevision,
        String appliedChecksum,
        long currentActiveRevision,
        String currentActiveChecksum,
        String activation,
        boolean idempotentReplay,
        String dataCommitStatus,
        String projectionStatus,
        String projectionJobId,
        OffsetDateTime firstReceivedAt,
        OffsetDateTime respondedAt) {

    public static final String ACTIVATION_ACTIVATED = "activated";
    public static final String ACTIVATION_IDEMPOTENT_REPLAY = "idempotent_replay";

    public static final String PROJECTION_PENDING = "pending";
    public static final String PROJECTION_READY = "ready";
    public static final String PROJECTION_RETRYING = "retrying";
    public static final String PROJECTION_DEAD_LETTER = "dead_letter";

    /** 公開投影が同版で ready になって初めて {@code DELIVERED} にできる */
    public boolean projectionIsReady() {
        return PROJECTION_READY.equals(projectionStatus);
    }

    public boolean projectionIsDeadLetter() {
        return PROJECTION_DEAD_LETTER.equals(projectionStatus);
    }
}
