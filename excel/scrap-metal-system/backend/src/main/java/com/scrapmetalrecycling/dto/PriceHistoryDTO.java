package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PriceHistoryDTO {

    private Long id;
    private Long productId;
    private String productName;
    private BigDecimal oldPrice;
    private BigDecimal newPrice;
    private BigDecimal oldDustRate;
    private BigDecimal newDustRate;
    private BigDecimal oldSalePrice;
    private BigDecimal newSalePrice;
    private String changeType;
    private String changeReason;
    private String changeSource;
    private String operatorName;
    private LocalDateTime createdAt;
}
