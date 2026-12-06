package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName("outbound_shipments")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class OutboundShipment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String shipmentNo;

    private LocalDate shipmentDate;

    private String buyerName;

    private String operatorName;

    private String notes;

    private BigDecimal totalWeight;

    private BigDecimal totalAmount;

    private Long slipId;

    private LocalDateTime createdAt;

    /** 明細一覧（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<OutboundShipmentItem> items = new ArrayList<>();
}
