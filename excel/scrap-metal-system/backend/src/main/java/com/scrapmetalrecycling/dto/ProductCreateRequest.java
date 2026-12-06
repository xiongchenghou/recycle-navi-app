package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;

@Data
@NoArgsConstructor
@AllArgsConstructor
public class ProductCreateRequest {

    private String name;

    private BigDecimal unitPrice;

    /** 売値（税抜・V171・任意） */
    private BigDecimal salePrice;

    private String category;

    private BigDecimal dustRate;

    /** 固定控除 kg（V129） */
    private BigDecimal defaultWeightDeduction;

    private Integer sortOrder;

    private String unit;

    private String marketMetalType;

    private BigDecimal recoveryRate;

    private BigDecimal processingFee;

    private String taxMaterialClassification;
}
