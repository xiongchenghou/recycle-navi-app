package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDateTime;

@TableName("price_history")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PriceHistory {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long productId;

    private String productName;

    private BigDecimal oldPrice;

    private BigDecimal newPrice;

    private BigDecimal oldDustRate;

    private BigDecimal newDustRate;

    /** 売値（税抜）の旧値。SALE_PRICE 行だけに入る（V218〔仮番〕）。null＝未設定。両方 null の SALE_PRICE 行は読めなかった旧い行 */
    private BigDecimal oldSalePrice;

    /** 売値（税抜）の新値。SALE_PRICE 行だけに入る（V218〔仮番〕）。null＝未設定 */
    private BigDecimal newSalePrice;

    /** MANUAL, BATCH, IMPORT */
    private String changeType;

    private String changeReason;

    /** どこで直したか（V218〔仮番〕）: BOARD / SELECTOR / GRID / UNDO / COMPETITOR。旧い行・RELATION・BATCH は null */
    private String changeSource;

    private String operatorName;

    private LocalDateTime createdAt;
}
