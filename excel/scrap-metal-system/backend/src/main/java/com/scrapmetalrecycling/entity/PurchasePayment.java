package com.scrapmetalrecycling.entity;

import com.baomidou.mybatisplus.annotation.IdType;
import com.baomidou.mybatisplus.annotation.TableId;
import com.baomidou.mybatisplus.annotation.TableName;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 買掛金支払 — 顧客への支払記録（買掛金の消込元）。
 */
@TableName("purchase_payments")
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PurchasePayment {

    @TableId(type = IdType.AUTO)
    private Long id;

    private Long customerId;

    private String customerName;

    private LocalDate paymentDate;

    /** CASH/TRANSFER */
    private String method;

    private String bankName;

    /** 振込先の支店・種別（普通/当座/貯蓄）・口座番号（全桁）・名義（V127・施行規則 10 条） */
    private String bankBranch;
    private String accountType;
    private String accountNumber;
    private String accountHolder;

    private BigDecimal amount;

    private String note;

    private String operatorName;

    /** ACTIVE/VOIDED */
    private String status;

    private LocalDateTime createdAt;
}
