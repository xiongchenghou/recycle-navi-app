package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("market_prices")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class MarketPrice {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate priceDate;

    /** COPPER, ALUMINUM, NICKEL, ZINC */
    private String metalType;

    /** LME price in USD/ton */
    private BigDecimal lmePriceUsd;

    /** JPY/USD exchange rate */
    private BigDecimal exchangeRate;

    /** Domestic reference price in JPY/kg */
    private BigDecimal domesticPrice;

    @Builder.Default
    private BigDecimal premium = BigDecimal.ZERO;

    private String source;

    private String operatorName;

    private String notes;

    private LocalDateTime createdAt;
}
