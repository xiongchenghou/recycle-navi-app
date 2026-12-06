package com.scrapmetalrecycling.dto;

import lombok.*;

import java.math.BigDecimal;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ShipmentItemDTO {

    private Long id;
    private Integer lineNo;
    private Long productId;
    private String productName;
    private BigDecimal agreedUnitPrice;
    /** 単価の税区分。派生伝票の原価を保持する。 */
    private String priceTaxMode;
    private BigDecimal finalUnitPrice;
    private BigDecimal ourWeight;
    private BigDecimal theirWeight;
    private BigDecimal tareWeight;
    private BigDecimal grossWeight;
    private BigDecimal netWeight;
    private BigDecimal finalWeight;
    private BigDecimal lineAmount;
    private String qualityNotes;
}
