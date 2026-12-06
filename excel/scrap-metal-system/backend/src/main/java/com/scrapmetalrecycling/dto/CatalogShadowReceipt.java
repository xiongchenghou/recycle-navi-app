package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;

/**
 * shadow 回執（{@code shadow-receipt-v2.schema.json}）の検証済みの姿。
 *
 * <p>差異の逐項（{@code differences[]}）はここに展開しない ——
 * 証拠の正本は {@code price_shadow_receipts.raw_receipt}（生バイト）で、
 * 集計値（件数・未説明件数・digest）だけを列に持つ。展開して持つと
 * 「展開結果と生バイトのどちらが正か」という二重管理が生まれる。</p>
 */
public record CatalogShadowReceipt(
        String receiptId,
        String eventId,
        String candidateId,
        String shadowEpoch,
        long sourceVersion,
        String receivedChecksum,
        Long currentActiveRevision,
        String currentActiveChecksum,
        String currentShadowEpoch,
        long lastAcceptedSourceVersion,
        int differenceCount,
        int unexplainedCount,
        String differenceDigest,
        boolean idempotentReplay,
        OffsetDateTime firstReceivedAt,
        OffsetDateTime respondedAt) {
}
