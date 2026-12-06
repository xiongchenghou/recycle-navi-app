package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableField;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@TableName("payments")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class Payment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    private BigDecimal amount;

    private LocalDate paymentDate;

    /** 支払方法: BANK_TRANSFER, CHECK, CASH, OFFSET */
    private String paymentMethod;

    /** 証拠ファイル（base64エンコード） */
    private String evidenceFile;

    private String notes;

    private String operatorName;

    private LocalDateTime createdAt;

    // ===== 入金取消（V26/F8。purchase_payments の ACTIVE/VOIDED を鏡映） =====

    /** ACTIVE=有効 / VOIDED=取消済み */
    private String status;

    private LocalDateTime voidedAt;

    private String voidedBy;

    /** 消込一覧（DB列ではない、Service層で手動ロード） */
    @TableField(exist = false)
    @Builder.Default
    private List<PaymentAllocation> allocations = new ArrayList<>();
}
