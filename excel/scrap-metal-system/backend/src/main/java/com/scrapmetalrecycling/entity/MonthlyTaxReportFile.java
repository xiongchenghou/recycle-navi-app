package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 税理士月次レポートの生成ファイル本体（V8）。
 * BYTEA 保存によりデプロイをまたいで同一バイトの再ダウンロードを保証する。
 */
@TableName("monthly_tax_report_files")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class MonthlyTaxReportFile {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long reportId;

    /** SALES / PURCHASE / EXPENSE / ZIP / PENDING_OUTBOUND / VOIDED_PURCHASE */
    private String fileType;

    private String fileName;

    /** ファイル本体（CSV: UTF-8 BOM + LF / ZIP） */
    private byte[] content;

    private LocalDateTime createdAt;

    /** 一覧表示用（findMetaByReportId の SQL 計算列 — テーブル列ではない） */
    @TableField(exist = false)
    private Long byteSize;

    /** データ行数（ヘッダ除く・ZIP は null。SQL 計算列） */
    @TableField(exist = false)
    private Integer rowCount;
}
