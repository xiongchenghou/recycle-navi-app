package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/**
 * 顧客前払残高 — 買掛金支払の過払い分を繰越して次回消込に使用する。
 * 主キー = customer_id（非自動採番）。
 */
@TableName("customer_prepaid_balances")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CustomerPrepaidBalance {

    @TableId(type = IdType.INPUT)
    private Long customerId;

    private BigDecimal balance;

    private LocalDateTime updatedAt;
}
