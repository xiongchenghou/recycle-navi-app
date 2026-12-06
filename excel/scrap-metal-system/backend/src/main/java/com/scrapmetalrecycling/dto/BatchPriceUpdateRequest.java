package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.util.List;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class BatchPriceUpdateRequest {

    /** null = all categories */
    private String category;

    /** null = all products in category */
    private List<Long> productIds;

    /** PERCENT or FIXED */
    private String adjustmentType;

    /** e.g. +5.0 (%) or +10 (yen) */
    private BigDecimal adjustmentValue;

    private String operatorName;

    private String reason;
}
