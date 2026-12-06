package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("customer_events")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerEvent {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    /** イベント種別: MEMO, CALL, VISIT, COMPLAINT, NOTE */
    private String eventType;

    private String eventContent;

    private String operatorName;

    private LocalDateTime createdAt;
}
