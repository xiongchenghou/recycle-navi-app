package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;

/**
 * 買掛金支払配分（消込明細） — 支払を各買掛金に配分した記録。
 * 支払がVOIDEDになった場合も行は保持する（履歴監査用。paid_amountは格納値で管理）。
 */
@TableName("purchase_payment_allocations")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PurchasePaymentAllocation {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long paymentId;

    private Long payableId;

    private BigDecimal amount;
}
