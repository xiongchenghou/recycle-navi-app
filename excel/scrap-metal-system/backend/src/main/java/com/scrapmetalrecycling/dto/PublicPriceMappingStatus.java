package com.scrapmetalrecycling.dto;

/**
 * 60→18 対応の状態。
 *
 * <p>契約 PPS-DEC-014: 人工 mapping が未確認なら {@code MAPPING_REVIEW} として記録し、
 * <b>真実の草稿・発布就緒・shadow・切源だけ</b>を止める。稳定 ID・移行・権限・
 * Outbox・署名・回執・grant・reset 保護など mapping の内容に依存しない基盤は続行してよい。</p>
 *
 * @param confirmed      確認済みの mapping があるか
 * @param mappingVersion 確認済みならその版名（wire の mappingVersion にそのまま載る）
 * @param mappedItemCount その版が覆っている公開項目数（18 でなければ草稿は作れない）
 */
public record PublicPriceMappingStatus(boolean confirmed, String mappingVersion, int mappedItemCount) {

    public static final String STATE_MAPPING_REVIEW = "MAPPING_REVIEW";
    public static final String STATE_CONFIRMED = "CONFIRMED";

    public static PublicPriceMappingStatus underReview() {
        return new PublicPriceMappingStatus(false, null, 0);
    }

    public String state() {
        return confirmed ? STATE_CONFIRMED : STATE_MAPPING_REVIEW;
    }

    /** 18 項すべてに対応が付いているか。1 項でも欠けたら部分公開になるので草稿は作らない */
    public boolean coversAllPublicItems() {
        return confirmed && mappedItemCount == 18;
    }
}
