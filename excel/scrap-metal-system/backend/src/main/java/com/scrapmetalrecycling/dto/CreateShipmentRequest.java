package com.scrapmetalrecycling.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CreateShipmentRequest {

    private Long customerId;

    @NotNull(message = "顧客名は必須です")
    private String customerName;

    /** 出荷日（省略時は現在時刻） */
    private String shipmentDate;

    private String vehiclePlate;
    private String driverInfo;

    /** 輸送方法: OWN_VEHICLE, PICKUP, THIRD_PARTY */
    private String transportType;

    /** 運賃負担者: OURS, THEIRS */
    private String freightBearer;

    private BigDecimal freightAmount;

    @NotNull(message = "操作員名は必須です")
    private String operatorName;

    private String notes;

    private String[] tags;

    /** 支払期日（明示指定時のみ、省略時はcustomer.paymentTermsから自動計算） */
    private LocalDate paymentDueDate;

    @NotEmpty(message = "明細が必要です")
    @Valid
    private List<CreateShipmentItemRequest> items;

    /** 写真（オプション） */
    private List<PhotoRequest> photos;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class CreateShipmentItemRequest {
        private Long productId;

        @NotNull(message = "商品名は必須です")
        private String productName;

        @NotNull(message = "合意単価は必須です")
        private BigDecimal agreedUnitPrice;
        /** 単価の税区分。派生伝票の原価を保持する。 */
        private String priceTaxMode;

        @NotNull(message = "当方計量は必須です")
        private BigDecimal ourWeight;

        private BigDecimal theirWeight;
        private BigDecimal tareWeight;
        private BigDecimal grossWeight;
        private String qualityNotes;
    }

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class PhotoRequest {
        private String photoType;
        private String imageData;
        private String fileName;
    }
}
