package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 伝票印刷スナップショット（F3）
 * 初回印刷時に SlipPrintDTO + 会社設定を JSON で凍結する。
 * 再印刷は必ずこのスナップショットから描画し、生データは読まない。
 * version は伝票ごとに増分（UNIQUE(slip_id, version)）。
 */
@TableName("slip_print_snapshots")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class SlipPrintSnapshot {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;
    private Integer slipNo;

    /** SlipPrintDTO のシリアライズ */
    private String snapshotJson;

    /** 会社設定（CompanySettings）のシリアライズ */
    private String companySettingsJson;

    /** 伝票ごとの版番号（1始まり増分） */
    private Integer version;

    private String createdBy;
    private LocalDateTime createdAt;
}
