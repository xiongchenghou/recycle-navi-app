package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("inventory_transactions")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class InventoryTransaction {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long productId;

    private String productName;

    /** INBOUND, OUTBOUND, ADJUSTMENT */
    private String transactionType;

    private BigDecimal weight;

    /** 出納帳エントリID（INBOUND時） */
    private Long ledgerEntryId;

    /** 伝票ID（INBOUND時） */
    private Long slipId;

    /** 伝票明細ID（INBOUND時） */
    private Long slipItemId;

    /** 出荷ID（OUTBOUND時） */
    private Long outboundShipmentId;

    /** 棚卸スナップショットID（ADJUSTMENT時） */
    private Long snapshotId;

    private String operatorName;

    private String notes;

    private LocalDateTime createdAt;
}
