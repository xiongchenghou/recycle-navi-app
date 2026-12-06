package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentDTO {

    private Long id;
    private String shipmentNo;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime shipmentDate;

    private Long customerId;
    private String customerName;
    private String status;

    private BigDecimal ourTotalWeight;
    private BigDecimal theirTotalWeight;
    private BigDecimal subtotalExclTax;
    private BigDecimal taxAmount;
    private BigDecimal totalInclTax;
    /** 出荷時点の税率(%)スナップショット（V26/F8）。NULL=旧内税10%確定/手動行 */
    private BigDecimal taxRate;
    private BigDecimal finalAmount;

    @JsonFormat(pattern = "yyyy-MM-dd")
    private LocalDate paymentDueDate;

    private String vehiclePlate;
    private String driverInfo;
    private String transportType;
    private String freightBearer;
    private BigDecimal freightAmount;
    private String operatorName;
    private String notes;
    private String[] tags;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime createdAt;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime updatedAt;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime confirmedAt;

    /** 派生元のSALE伝票ID（source='SLIP' の場合のみ） */
    private Long slipId;

    /** 作成経路: MANUAL | SLIP */
    private String source;

    /** 紐付く請求書ID（未請求は NULL） */
    private Long invoiceId;

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime voidedAt;
    private String voidedBy;
    private String voidReason;

    /** 明細 */
    @Builder.Default
    private List<ShipmentItemDTO> items = new ArrayList<>();

    /** 調整記録 */
    @Builder.Default
    private List<ShipmentAdjustmentDTO> adjustments = new ArrayList<>();

    /** 写真枚数 */
    private Integer photoCount;

    /** 消込済み金額 */
    private BigDecimal paidAmount;

    /** 未払い残高 */
    private BigDecimal unpaidAmount;
}
