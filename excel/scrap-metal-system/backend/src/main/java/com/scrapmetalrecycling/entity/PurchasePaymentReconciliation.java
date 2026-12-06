package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

/** 振込支払と銀行明細の追加式照合記録。 */
@TableName("purchase_payment_reconciliations")
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PurchasePaymentReconciliation {
    @TableId(type = IdType.AUTO)
    private Long id;
    private Long paymentId;
    private BigDecimal systemAmount;
    private BigDecimal statementAmount;
    private BigDecimal differenceAmount;
    /** MATCHED / DIFFERENCE */
    private String outcome;
    private String note;
    private String reconciledBy;
    private LocalDateTime reconciledAt;
}
