package com.scrapmetalrecycling.dto;

import com.fasterxml.jackson.annotation.JsonFormat;
import lombok.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;

/**
 * 買掛金支払DTO。
 * POST /payables/payments 応答契約: {id, allocations:[{payableId, amount}], prepaidUsed, prepaidAdded}
 * GET /payables/payments 一覧契約: {id, customerId, customerName, paymentDate, method,
 *   bankName, amount, note, operatorName, status, createdAt}
 */
@Data
@NoArgsConstructor
@AllArgsConstructor
@Builder
public class PayablePaymentDTO {

    private Long id;
    private Long customerId;
    private String customerName;
    private LocalDate paymentDate;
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

    @JsonFormat(pattern = "yyyy-MM-dd HH:mm:ss")
    private LocalDateTime createdAt;

    private List<AllocationDTO> allocations;

    /** 今回の支払で消費した前払残高 */
    private BigDecimal prepaidUsed;

    /** 今回の支払で前払残高へ繰越した額 */
    private BigDecimal prepaidAdded;

    /** Task 3 physical cash facts; projected from immutable cash_events. */
    private Long cashPayoutEventId;
    private Long cashReturnEventId;
    private Boolean cashFactImmutable;

    /** Command response only: CREATED or REPLAYED_SNAPSHOT. */
    private String cashCommandDisposition;

    @Data
    @NoArgsConstructor
    @AllArgsConstructor
    @Builder
    public static class AllocationDTO {
        private Long payableId;
        private BigDecimal amount;
    }
}
