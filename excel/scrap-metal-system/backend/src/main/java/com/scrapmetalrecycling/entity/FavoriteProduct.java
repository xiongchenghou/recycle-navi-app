package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

@TableName("favorite_products")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class FavoriteProduct {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long operatorId;

    private Long productId;

    @Builder.Default
    private Integer useCount = 0;

    private LocalDateTime lastUsed;

    @Builder.Default
    private Boolean isFavorited = false;
}
