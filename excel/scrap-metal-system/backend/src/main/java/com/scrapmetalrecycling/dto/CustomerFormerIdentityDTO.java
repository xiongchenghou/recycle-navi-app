package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.time.LocalDateTime;

/**
 * 顧客の旧識別子 1 行（{@code GET /customers/{id}/former-identities}）。
 *
 * <p>統合で引き継いだ旧名・旧車号（{@code kind = MERGE}）と、本人の改名・換車で残した旧値
 * （{@code kind = CHANGE}、大王裁定 2026-09-16 Q4）が同じ表に並ぶ。画面はこれで
 * 「車号 12 → 15（2026-09-16 変更）」と言える。閲覧は監査を書かない（REQ 21-4）。</p>
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerFormerIdentityDTO {
    private Long id;
    private String formerName;
    private String formerPlateNo;
    private String formerRegion;
    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime changedAt;
    /** MERGE = 顧客統合で引き継いだ旧値 ／ CHANGE = 本人の改名・換車 */
    private String kind;
    /** MERGE のとき統合元の顧客 id。CHANGE のときは本人 */
    private Long sourceCustomerId;
    /** CHANGE を行った操作者名（customer_events から）。不明なら null */
    private String changedBy;
}
