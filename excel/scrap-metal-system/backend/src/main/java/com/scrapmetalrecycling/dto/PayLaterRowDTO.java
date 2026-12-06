package com.scrapmetalrecycling.dto;

import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * 後日払いの 1 件（大王 2026-09-27「未払い一覧」）。買掛金の行（purchase_payables）と伝票を 1 回の JOIN で読む。
 * {@code status}: UNPAID（まだ）/ PAID（払った）。{@code slipStatus}: 伝票の状態（SAVED なら未印刷＝まだ払えない）
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PayLaterRowDTO {
    private Long payableId;
    private Long slipId;
    private Integer slipNo;
    private String customerName;
    private String slipType;
    private LocalDate slipDate;
    private LocalDate dueDate;
    private BigDecimal amount;
    private String status;
    private String slipStatus;
    private LocalDateTime paidAt;
    private String paidBy;
}
