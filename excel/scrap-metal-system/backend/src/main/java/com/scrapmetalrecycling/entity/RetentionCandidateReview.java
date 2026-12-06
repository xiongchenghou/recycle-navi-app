package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** 候補への店員の答え（V223〔仮番〕）。履歴を残し、効くのは客ごとの最新 1 行。 */
@TableName("retention_candidate_reviews")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class RetentionCandidateReview {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    /** YES（札を付ける）／NO（敏感ではない・90 日は候補に出さない）／LATER（snoozeUntil まで出さない） */
    private String decision;

    private LocalDate snoozeUntil;
    private String decidedBy;
    private LocalDateTime decidedAt;

    /** 押し間違いを「取り消す」で戻した人・時刻（行は消さない。取り消した答えは効かない） */
    private String undoneBy;
    private LocalDateTime undoneAt;
}
