package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 「離れそうな方」に入った記録（V223〔仮番〕）。朝の仕事が 1 日 1 回書く。
 * 「戻ってきた」＝入った日から 30 日以内に買取で来た（大王 11-21 問答卡）。戻ったかは来場から読む。
 */
@TableName("retention_absence_episodes")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RetentionAbsenceEpisode {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;
    /** 離れる前に最後に来た日（同じ不在を 2 度数えない鍵） */
    private LocalDate lastVisitBefore;
    /** いつもの間隔の 2 倍を超えた最初の日（計算上） */
    private LocalDate overdueSince;
    /** 一覧に入った日（朝の仕事が見つけた日） */
    private LocalDate flaggedOn;
    private LocalDateTime flaggedAt;
}
