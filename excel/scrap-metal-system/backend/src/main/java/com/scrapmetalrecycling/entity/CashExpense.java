package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("cash_expenses")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class CashExpense {

    @TableId(type = IdType.AUTO)
    private Long id;

    private LocalDate expenseDate;

    private LocalDateTime expenseTime;

    /** 領収書（票面）の発行日（V135）。付款日 expenseDate とは別物で、残高・帰属月・税理士 CSV には使わない。NULL=未入力 */
    private LocalDate receiptDate;

    private Long categoryId;

    private String categoryName;

    private BigDecimal amount;

    private String description;

    private String operatorName;

    private LocalDateTime createdAt;

    // ===== 受控科目への分類（V11/F4。内部管理のみ） =====
    // ⚠️ description / categoryName（原文）は絶対に書き換えない。
    //    税理士提出CSVの摘要は原文をそのまま出力し続ける（バイト忠実性）。

    /** 受控科目。NULL = 未分類（プリフライト検査10 が拾う） */
    private Long accountId;

    private LocalDateTime classifiedAt;

    /** 分類した主体。'AUTO'（別名の完全一致） または 操作員名（手動分類） */
    private String classifiedBy;

    /** Read-only Task 3 cash links; these are not columns in the legacy expense table. */
    @TableField(exist = false)
    private Long cashPayoutEventId;

    @TableField(exist = false)
    private Long cashReturnEventId;

    @TableField(exist = false)
    private Boolean cashFactImmutable;

    /** Command response only; replay is the immutable original result, not the current row. */
    @TableField(exist = false)
    private String cashCommandDisposition;
}
