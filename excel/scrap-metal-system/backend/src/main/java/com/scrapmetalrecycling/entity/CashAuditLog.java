package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 入金・費用の削除監査（V22）。
 *
 * 削除の直前に行のスナップショットを書いてから消す。書込みは削除と同一トランザクション —
 * 監査が書けなければ削除ごと失敗させる（記録の残らない削除を成立させない）。
 * slip_audit_log は伝票軸のため、伝票に紐づかない現金行はこちらに記録する。
 */
@TableName("cash_audit_log")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CashAuditLog {

    @TableId(type = IdType.AUTO)
    private Long id;

    /** DEPOSIT(入金) / EXPENSE(費用) */
    private String entityType;

    /** 削除された行の id */
    private Long entityId;

    /** DELETE */
    private String action;

    /** 削除された行の日付（入金日/費用日）— 「締めの後に何が消されたか」を日付で引く */
    private LocalDate entryDate;

    /** 削除された金額 */
    private BigDecimal amount;

    /** 行スナップショット（種別・摘要・元の操作者など、復元判断に足る情報） */
    private String detail;

    /** 削除を行った操作者 */
    private String operatorName;

    private LocalDateTime createdAt;
}
