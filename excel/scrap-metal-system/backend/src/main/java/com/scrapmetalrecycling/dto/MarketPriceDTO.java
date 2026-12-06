package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class MarketPriceDTO {

    private Long id;
    private LocalDate priceDate;
    private String metalType;
    private BigDecimal lmePriceUsd;
    private BigDecimal exchangeRate;
    private BigDecimal domesticPrice;
    private BigDecimal premium;
    private String source;
    private String operatorName;
    private String notes;
}
