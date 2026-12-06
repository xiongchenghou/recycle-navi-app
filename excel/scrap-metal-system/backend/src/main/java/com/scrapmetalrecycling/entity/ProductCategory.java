package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("product_categories")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ProductCategory {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String name;

    @Builder.Default
    private Integer displayOrder = 0;

    @Builder.Default
    private String color = "#64748b";

    @Builder.Default
    private String icon = "";

    @Builder.Default
    private Boolean isActive = true;

    private LocalDateTime createdAt;
}
