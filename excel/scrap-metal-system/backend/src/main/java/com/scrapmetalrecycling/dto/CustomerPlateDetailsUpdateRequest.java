package com.scrapmetalrecycling.dto;

import java.util.UUID;
import lombok.Data;

/**
 * 車牌3項目だけを楽観的に更新する要求。
 * 新値が null の項目は触らず、空文字は明示クリアとして扱う。
 */
@Data
public class CustomerPlateDetailsUpdateRequest {
    private String expectedPlateRegion;
    private String expectedPlateClass;
    private String expectedPlateKana;
    private String plateRegion;
    private String plateClass;
    private String plateKana;
    /**
     * この書き込みを運んで来た受付（「受け取る」の書き戻しだけが付ける）。2026-09-25 本地 E2E ①。
     *
     * <p>在れば、その受付が証件で一意に確かめた人と書き先の顧客が違うとき 409
     * {@code COUNTER_IDENTITY_MISMATCH} で断る（{@link CustomerDeclaredFillRequest#getCounterSessionId()} と同じ）。
     * 開単中の車牌補完など受付を通らない呼び出しは付けないので、これまでどおり。</p>
     */
    private UUID counterSessionId;
}
