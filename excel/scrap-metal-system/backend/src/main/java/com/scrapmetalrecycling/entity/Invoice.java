package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

@TableName("invoices")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Invoice {

    @TableId(type = IdType.AUTO)
    private Long id;

    private String invoiceNo;

    private Long customerId;

    private String customerName;

    /**
     * ステータス:
     *   請求書ライフサイクル: DRAFT → ISSUED → PARTIAL → PAID（+ CANCELLED）
     *   旧・発票号マスタ用途: ACTIVE / INACTIVE（後方互換のため共存）
     */
    private String status;

    /** 発行日（JST） */
    private LocalDate issueDate;

    /** 締日（この日以前の未請求出荷を集約） */
    private LocalDate closingDate;

    /** 支払期日（顧客請求ルール / paymentTerms から解決） */
    private LocalDate dueDate;

    /** 税抜小計（紐付く出荷の subtotal_excl_tax 合計） */
    private BigDecimal subtotal;

    /** 消費税額（紐付く出荷の tax_amount 合計） */
    private BigDecimal taxAmount;

    /** 税込合計（紐付く出荷の total_incl_tax 合計） */
    private BigDecimal totalAmount;

    /** 入金消込済み金額（紐付く出荷への消込のロールアップ） */
    private BigDecimal paidAmount;

    private String notes;

    private LocalDateTime createdAt;

    private LocalDateTime updatedAt;
}
