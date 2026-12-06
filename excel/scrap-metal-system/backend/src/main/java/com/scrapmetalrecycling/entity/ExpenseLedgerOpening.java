package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** 経費一覧の期首繰越の起点（V142）。「asOfDate の初めの残高は amount 円」。マイナス可。 */
@TableName("expense_ledger_opening")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class ExpenseLedgerOpening {
    @TableId(type = IdType.AUTO)
    private Long id;
    private LocalDate asOfDate;
    private BigDecimal amount;
    private String note;
    private String setBy;
    private LocalDateTime setAt;
}
