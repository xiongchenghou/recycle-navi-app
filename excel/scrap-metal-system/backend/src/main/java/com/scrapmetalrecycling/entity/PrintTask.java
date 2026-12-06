package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 印刷タスクキュー（F3）— 印刷失敗しても受付（伝票入力）を止めないための残務キュー。
 * 1伝票につき未処理（FAILED）タスクは1件のみ（Service層でdedupe）。
 * 印刷成功で自動 COMPLETED、手動対応済みは理由付きで CLOSED。
 */
@TableName("print_tasks")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PrintTask {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;
    private Integer slipNo;

    /** FAILED / COMPLETED / CLOSED */
    private String status;

    private String failureReason;
    private String closedReason;
    private String operatorName;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
