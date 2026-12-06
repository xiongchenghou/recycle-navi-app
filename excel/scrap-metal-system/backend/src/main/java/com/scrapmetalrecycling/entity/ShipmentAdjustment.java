package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("shipment_adjustments")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentAdjustment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long shipmentId;

    /** 対象明細行ID（null = 全体調整） */
    private Long lineId;

    /** 調整種別: WEIGHT, PRICE, DEDUCTION, OTHER */
    private String adjustmentType;

    private BigDecimal originalValue;

    private BigDecimal adjustedValue;

    private String reason;

    private String operatorName;

    private LocalDateTime createdAt;
}
