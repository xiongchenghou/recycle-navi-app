package com.scrapmetalrecycling.dto;

import lombok.*;

import java.time.LocalDateTime;

/**
 * 印刷タスクDTO（F3）— GET /print-tasks
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PrintTaskDTO {

    private Long id;
    private Long slipId;
    private Integer slipNo;
    /** 帰属バッチの番号（バッチ生まれでない伝票は null） */
    private String status;
    private String failureReason;
    private String closedReason;
    private String operatorName;
    private LocalDateTime createdAt;
}
