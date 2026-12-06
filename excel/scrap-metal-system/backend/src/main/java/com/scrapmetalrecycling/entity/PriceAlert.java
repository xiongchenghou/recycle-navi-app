package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("price_alerts")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PriceAlert {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String metalType;

    private BigDecimal oldPrice;
    private BigDecimal newPrice;
    private BigDecimal changeAmount;
    private BigDecimal changePercent;

    private LocalDate alertDate;

    /** 対象品目名（V24）。これが無いと画面に「COMPETITOR」としか出せない */
    private String productName;

    /** 出どころ（V24）。競合店名など。どこの値段が動いたのかが判断に要る */
    private String sourceName;

    @Builder.Default
    private Boolean isRead = false;

    private LocalDateTime createdAt;
}
