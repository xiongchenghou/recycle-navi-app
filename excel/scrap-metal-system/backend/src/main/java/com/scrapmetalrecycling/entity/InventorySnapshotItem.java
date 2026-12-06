package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;

@TableName("inventory_snapshot_items")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class InventorySnapshotItem {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long snapshotId;

    private Long productId;

    private String productName;

    /** システム計算在庫量 */
    private BigDecimal systemWeight;

    /** 実地棚卸量（ユーザー入力） */
    private BigDecimal actualWeight;

    /** 差異 = actual - system */
    private BigDecimal difference;
}
