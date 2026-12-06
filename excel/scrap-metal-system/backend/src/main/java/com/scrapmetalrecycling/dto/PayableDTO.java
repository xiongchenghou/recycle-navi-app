package com.scrapmetalrecycling.dto;

import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;

/**
 * 買掛金一覧行DTO — フロント契約（camelCase固定）:
 * {id, slipId, slipNo, customerId, customerName, dueDate:"YYYY-MM-DD",
 *  amount, paidAmount, remaining, status, overdue}
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PayableDTO {

    private Long id;
    private Long slipId;

    /** 伝票番号（slips への単一JOINで取得 — N+1なし） */
    private Integer slipNo;

    private Long customerId;
    private String customerName;

    private LocalDate dueDate;

    private BigDecimal amount;
    private BigDecimal paidAmount;

    /** 残額 = amount - paidAmount（サービス層で算出） */
    private BigDecimal remaining;

    /** UNPAID/PARTIAL/PAID/CANCELLED */
    private String status;

    /** 期限超過 = due_date < today かつ status ∈ {UNPAID, PARTIAL} */
    private Boolean overdue;

    /**
     * 元伝票の状態（SAVED/PRINTED/LEDGER_CONFIRMED/VOID、伝票が消えていれば DELETED）。
     * マッパーの CASE 式が必ず値を入れるので NULL にはならない。
     */
    private String slipStatus;

    /**
     * P1: 元伝票が作廃・削除され、債務の根拠を失った行。
     * true の行は未払合計にも自動充当にも入れてはいけない（画面では赤で明示する）。
     */
    private Boolean slipVoided;
}
