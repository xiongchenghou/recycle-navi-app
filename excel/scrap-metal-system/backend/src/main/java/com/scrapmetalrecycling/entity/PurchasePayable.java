package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 買掛金台帳 — MONTHLY(月結)/TRANSFER(振込)伝票の記帳時に自動生成される支払債務。
 * 冪等キー = slip_id（uk_payable_slip）。
 */
@TableName("purchase_payables")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PurchasePayable {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long slipId;

    private Long customerId;

    private String customerName;

    /** 支払期日（締日/支払日ルール or 伝票日+30日） */
    private LocalDate dueDate;

    private BigDecimal amount;

    private BigDecimal paidAmount;

    /** UNPAID/PARTIAL/PAID/CANCELLED */
    private String status;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;

    /** 後日払い（V126）: 支払った時刻（JST）。月結・振込では null */
    private LocalDateTime paidAt;

    /** 後日払い（V126）: 支払った担当者。月結・振込では null */
    private String paidBy;
}
