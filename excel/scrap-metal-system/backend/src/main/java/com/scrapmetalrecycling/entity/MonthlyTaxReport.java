package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDateTime;

/**
 * 税理士月次レポート（V8）。
 *
 * ステータス機:
 *   NOT_STARTED（行なし）→ GENERATED → SENT
 *   → CHANGED_AFTER_SENT（送付後にソースデータ変化をハッシュ比較で検知）
 *   → CORRECTION_GENERATED（修正版 v2+ を生成、correction_reason 必須）
 */
@TableName("monthly_tax_reports")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class MonthlyTaxReport {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 対象月: 'YYYY-MM' 形式（例: 2026-06） */
    private String yearMonth;

    @Builder.Default
    private Integer version = 1;

    /** GENERATED / SENT / CHANGED_AFTER_SENT / CORRECTION_GENERATED */
    @Builder.Default
    private String status = "GENERATED";

    private LocalDateTime generatedAt;

    private LocalDateTime sentAt;

    private String operatorName;

    /** 修正版（送付後の再生成）の理由。v2以降で必須 */
    private String correctionReason;

    /** 生成時プリフライト結果のJSONスナップショット */
    private String checkResultJson;

    /** 対象月ソースデータの決定的シリアライズに対する SHA-256（送付後変化検知用） */
    private String sourceSnapshotHash;

    /** 凍結済みZIPを人が確認した時刻。新しい版は null から始まる。 */
    private LocalDateTime reviewedAt;

    private String reviewedBy;

    /** 確認対象だった persisted ZIP bytes の SHA-256（小文字hex） */
    private String reviewedZipSha256;

    private LocalDateTime createdAt;
}
