package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName("inventory_snapshots")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class InventorySnapshot {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate snapshotDate;

    private LocalDate periodStart;

    private LocalDate periodEnd;

    /** DRAFT, CONFIRMED */
    private String status;

    private String operatorName;

    private String notes;

    private LocalDateTime createdAt;

    private LocalDateTime confirmedAt;

    /** 明細一覧（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<InventorySnapshotItem> items = new ArrayList<>();
}
