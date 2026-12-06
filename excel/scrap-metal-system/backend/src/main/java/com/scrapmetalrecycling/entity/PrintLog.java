package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 印刷ログ（F3）— 1印刷 = 1行。初回/再印刷・成否・使用スナップショットを記録する。
 */
@TableName("print_logs")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PrintLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;
    private Integer slipNo;

    /** 印刷に使用したスナップショット（最新版へのリンク） */
    private Long snapshotId;

    /** FIRST / REPRINT */
    private String printType;

    /** SUCCESS / FAILED / MANUAL_FAILED */
    private String result;

    private String errorMessage;
    private String operatorName;
    private LocalDateTime createdAt;
}
