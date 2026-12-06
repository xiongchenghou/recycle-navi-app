package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

@TableName("copper_prices")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CopperPrice {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate priceDate;

    // JX金属 建値（円/kg）
    private BigDecimal price;

    @Builder.Default
    private String source = "JX金属";
}
