package com.scrapmetalrecycling.dto;

import java.time.OffsetDateTime;

/**
 * 官网 active-state の<b>最後の観測</b>。
 *
 * <p>これは官网が持っている事実の写しであって、订单系统のものではない。
 * {@code publisherEpoch} も {@code currentShadowEpoch} も官网が所有し、
 * 订单側は<b>読んで携えるだけ</b>（契約 PPS-DEC-008）。ここで作ったり増やしたりはしない。</p>
 */
public record WebsiteActiveState(
        String sourceMode,
        long publisherEpoch,
        boolean publicationReady,
        Long currentActiveRevision,
        String currentActiveChecksum,
        boolean shadowAccepted,
        String currentShadowEpoch,
        Long lastAcceptedSourceVersion,
        OffsetDateTime observedAt,
        OffsetDateTime fetchedAt) {

    public static final String MODE_ACTIVE = "web_order_active";

    /** 正式 publication を受け付けるのは web_order_active かつ bootstrap 済みのときだけ */
    public boolean acceptsFormalPublication() {
        return MODE_ACTIVE.equals(sourceMode) && publicationReady;
    }
}
