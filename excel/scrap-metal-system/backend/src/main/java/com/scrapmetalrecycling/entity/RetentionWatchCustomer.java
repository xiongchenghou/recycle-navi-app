package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 価格に敏感な客の札（V223〔仮番〕・裁定 306）。1 客 1 行。
 * 外すときは消さずに {@code active=false}（誰がいつ外したかを残す）。
 */
@TableName("retention_watch_customers")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RetentionWatchCustomer {

    @TableId(type = IdType.INPUT)
    private Long customerId;

    private Boolean active;

    /** MANUAL（店員が付けた）／CANDIDATE（システムの候補を店員が「はい」と確かめた） */
    private String origin;

    /** 流れた先（例: 新栄）。自由記入 */
    private String competitorLabel;

    /** 主に売る重点品目（products.id のカンマ区切り）。開単の提示はこの品目の差を先に見る */
    private String focusProductIds;

    private String note;
    private String markedBy;
    private LocalDateTime markedAt;
    private String unmarkedBy;
    private LocalDateTime unmarkedAt;
    private LocalDateTime updatedAt;
}
