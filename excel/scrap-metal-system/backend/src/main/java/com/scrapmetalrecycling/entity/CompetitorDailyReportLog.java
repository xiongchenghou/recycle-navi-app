package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 競合価格日報の「最後に報告した状態」（V66）。
 *
 * <p>日次のログではなく<b>変化の履歴</b>。行が増えるのは
 * 「送った日」と「候補が消えた日」だけで、同じ顔ぶれが続く日は 1 行も増えない。
 * 詳しい規則は {@code V66__competitor_report_dedup.sql} と
 * {@link com.scrapmetalrecycling.service.CompetitorDailyReportService}。</p>
 */
@TableName("competitor_daily_report_log")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CompetitorDailyReportLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** 判定した営業日（監査用。防重複の鍵ではない） */
    private LocalDate reportDate;

    /**
     * しきい値超過の {@code 自社品目ID:向き} を並べ替えて連結した文字列。
     * 候補ゼロの日は空文字列。<b>これが防重複の鍵</b>。
     */
    private String signature;

    /** その時点の見直し候補の件数（候補ゼロの日は 0） */
    private Integer gapCount;

    private LocalDateTime createdAt;
}
