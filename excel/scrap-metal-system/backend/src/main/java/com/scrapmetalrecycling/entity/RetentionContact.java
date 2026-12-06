package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/** 引き留めの連絡の記録（V223〔仮番〕）。効果の集計（連絡した人のうち何人が戻ったか）の元。 */
@TableName("retention_contacts")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RetentionContact {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;
    private LocalDateTime contactedAt;
    /** PHONE／LINE／SMS／IN_PERSON／OTHER */
    private String channel;
    /** REACHED／NO_ANSWER／WILL_COME／DECLINED／OTHER */
    private String result;
    private String note;
    private String recordedBy;
    private LocalDateTime recordedAt;
}
