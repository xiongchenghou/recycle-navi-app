package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("collection_logs")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CollectionLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    private Long shipmentId;

    private LocalDate actionDate;

    /** 督促方法: PHONE, EMAIL, VISIT, LETTER, FAX */
    private String method;

    /** 督促内容 */
    private String content;

    /** 相手応答 */
    private String response;

    /** 次回アクション */
    private String nextAction;

    private String operatorName;

    private LocalDateTime createdAt;
}
