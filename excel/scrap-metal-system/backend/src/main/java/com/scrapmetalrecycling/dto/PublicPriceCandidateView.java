package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 候補（草稿）の全体像。<b>18 項すべて</b>を持つ —— 変化した項目だけを返してはいけない
 * （契約 §2.1: 「不得只返回变化项，也不得在前端自行拼装最终 publication」）。
 */
public record PublicPriceCandidateView(
        String candidateId,
        String kind,
        long sourceVersion,
        String mappingVersion,
        long candidateVersion,
        String checksum,
        String origin,
        Long rollbackOfRevision,
        OffsetDateTime generatedAt,
        List<PublicPriceItemWire> items) {

    public PublicPriceCandidateView {
        if (items == null || items.size() != 18) {
            throw new IllegalStateException("候補は常に 18 項ちょうど（部分公開はしない）");
        }
    }
}
