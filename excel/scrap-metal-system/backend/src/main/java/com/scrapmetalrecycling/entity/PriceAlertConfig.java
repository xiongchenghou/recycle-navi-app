package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("price_alert_configs")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PriceAlertConfig {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String metalType;

    /** AMOUNT or PERCENT */
    private String thresholdType;

    private BigDecimal thresholdValue;

    @Builder.Default
    private Boolean isEnabled = true;

    private LocalDateTime updatedAt;
}
