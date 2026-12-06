package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("competitor_product_mappings")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorProductMapping {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String competitorCode;
    private String competitorProductName;

    /** 自社側は ID で持つ。名前で持つと改名した瞬間に黙って切れる */
    private Long ourProductId;

    /** CONFIRMED / UNCONFIRMED / NOT_APPLICABLE */
    private String confirmationStatus;

    private String confirmedBy;
    private LocalDateTime confirmedAt;
    private String note;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
