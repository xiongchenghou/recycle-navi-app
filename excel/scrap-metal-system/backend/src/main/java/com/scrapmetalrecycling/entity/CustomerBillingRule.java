package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("customer_billing_rules")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerBillingRule {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    /** AMOUNT / PRODUCT / OTHER */
    private String conditionType;

    /** GTE / LTE / EQ */
    private String conditionOperator;

    private BigDecimal conditionValue;

    private String actionDescription;

    private Integer priority;

    private Boolean isActive;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
