package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;

@TableName("outbound_shipment_items")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OutboundShipmentItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long shipmentId;

    private Long productId;

    private String productName;

    private BigDecimal weight;

    private BigDecimal unitPrice;

    private BigDecimal amount;
}
