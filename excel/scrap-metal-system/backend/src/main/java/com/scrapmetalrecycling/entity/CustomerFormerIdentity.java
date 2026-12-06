package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 統合先が引き継いだ旧名・旧車号（V11/F4）。
 *
 * <p>統合すると統合元は通常検索から消えるが、現場は旧名や旧車号で探し続ける。
 * この表があることで「旧: ○○」として統合先に辿り着ける。</p>
 */
@TableName("customer_former_identities")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerFormerIdentity {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 統合先（TARGET）の顧客ID — 検索がここへ解決する */
    private Long customerId;

    private String formerName;

    private String formerPlateNo;

    private String formerRegion;

    /** 由来となった統合元の顧客ID */
    private Long sourceCustomerId;

    private LocalDateTime createdAt;
}
