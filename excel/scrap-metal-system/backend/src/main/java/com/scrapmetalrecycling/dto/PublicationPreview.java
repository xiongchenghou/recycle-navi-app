package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 提出可能なプレビュー。契約 §2.1 が列挙する束縛を<b>全部</b>持つ。
 *
 * <p>confirm はこれらを 1 つずつ照合し直す。1 つでも変わっていたら
 * 「もう一度プレビューし直せ」と返す —— 見せた差異と実際に凍結する内容が
 * ずれるくらいなら、やり直させるほうが安い。</p>
 */
public record PublicationPreview(
        String previewId,
        String candidateId,
        String candidateChecksum,
        long candidateVersion,
        String mappingVersion,
        long publisherEpoch,
        Long baseRevision,
        String baseChecksum,
        String diffHash,
        Long actorOperatorId,
        String actorLoginCode,
        OffsetDateTime issuedAt,
        OffsetDateTime expiresAt,
        String status,
        /** 完全 18 項ぶんの差異（変化していない項目も含む） */
        List<PublicPriceDiffRow> diff) {

    public boolean isExpiredAt(OffsetDateTime now) {
        return !now.isBefore(expiresAt);
    }

    public boolean isConsumed() {
        return "CONSUMED".equals(status);
    }
}
